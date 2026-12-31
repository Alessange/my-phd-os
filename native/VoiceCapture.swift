import AVFoundation
import Foundation
import Speech

// One short-lived child per explicit press. Raw audio never leaves memory.
// The only stdout messages are a ready signal and one final JSON result.
private func reply(_ key: String, _ value: String) -> Never {
    let data = try! JSONEncoder().encode([key: value])
    FileHandle.standardOutput.write(data)
    exit(0)
}

private func fail(_ code: String) -> Never { reply("error", code) }

@main
@MainActor
private final class VoiceCapture {
    private var engine: AVAudioEngine?
    private var finishInput: (() -> Void)?
    private var silence: Task<Void, Never>?
    private var legacyTask: SFSpeechRecognitionTask?
    private var text = ""
    private var stopping = false

    static func main() async {
        let args = CommandLine.arguments
        guard args.count == 3, ["--listen", "--prepare", "--probe"].contains(args[1]),
              ["zh-CN", "en-US"].contains(args[2]) else { fail("invalid") }
        let capture = VoiceCapture()
        let mode = args[1]
        if mode == "--listen" {
            // A stop message preserves the last utterance. A disconnected parent discards it.
            FileHandle.standardInput.readabilityHandler = { file in
                if file.availableData.isEmpty { exit(1) }
                Task { @MainActor in capture.stop() }
            }
        }
        let locale = Locale(identifier: args[2])
        if #available(macOS 26, *), SpeechTranscriber.isAvailable,
           let language = await SpeechTranscriber.supportedLocale(equivalentTo: locale) {
            await capture.analyze(language, mode: mode)
        } else {
            await capture.legacy(locale, mode: mode)
        }
    }

    private func askForMicrophone() async {
        guard await AVCaptureDevice.requestAccess(for: .audio) else { fail("microphone") }
    }

    private func start(_ feed: @escaping @Sendable (AVAudioPCMBuffer) -> Void) {
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { fail("device") }
        input.installTap(onBus: 0, bufferSize: 2048, format: format) { audio, _ in feed(audio) }
        do {
            engine.prepare()
            try engine.start()
        } catch { fail("device") }
        self.engine = engine
        FileHandle.standardOutput.write(Data("listening\n".utf8))
        Task {
            try? await Task.sleep(for: .seconds(12))
            if self.text.isEmpty { self.stop() }
        }
        Task {
            try? await Task.sleep(for: .seconds(45))
            self.stop()
        }
    }

    private func heard(_ transcript: String) {
        guard !transcript.isEmpty, text != transcript else { return }
        text = transcript
        silence?.cancel()
        guard !stopping else { return }
        silence = Task {
            do { try await Task.sleep(for: .milliseconds(1800)) } catch { return }
            self.stop()
        }
    }

    private func stop() {
        if stopping { return }
        guard let engine else { fail("canceled") }
        stopping = true
        silence?.cancel()
        engine.stop()
        engine.inputNode.removeTap(onBus: 0)
        finishInput?()
        Task {
            try? await Task.sleep(for: .seconds(5))
            self.complete()
        }
    }

    private func complete() -> Never {
        let transcript = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if transcript.isEmpty { fail("silent") }
        reply("text", transcript)
    }

    @available(macOS 26, *)
    private func analyze(_ locale: Locale, mode: String) async {
        let transcriber = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
        if mode == "--probe" {
            let status = await AssetInventory.status(forModules: [transcriber])
            reply("status", String(describing: status))
        }
        do {
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [transcriber]) {
                try await request.downloadAndInstall()
            }
        } catch { fail("assets") }
        if mode == "--prepare" { reply("status", "installed") }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
        else { fail("unsupported") }
        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let (stream, continuation) = AsyncStream<AnalyzerInput>.makeStream()
        do {
            try await analyzer.prepareToAnalyze(in: format)
            try await analyzer.start(inputSequence: stream)
        } catch { fail("recognizer") }
        finishInput = {
            continuation.finish()
            Task {
                do { try await analyzer.finalizeAndFinishThroughEndOfInput() }
                catch { fail("recognizer") }
            }
        }
        await askForMicrophone()
        let converter = AudioConverter(output: format)
        start { buffer in
            if let converted = converter.convert(buffer) {
                continuation.yield(AnalyzerInput(buffer: converted))
            }
        }
        var stable = ""
        do {
            for try await result in transcriber.results {
                let fragment = String(result.text.characters)
                heard(stable + fragment)
                if result.isFinal { stable += fragment }
            }
        } catch { fail("recognizer") }
        complete()
    }

    // Intel and older macOS. A recognizer that requires network access is never started.
    private func legacy(_ locale: Locale, mode: String) async {
        guard let recognizer = SFSpeechRecognizer(locale: locale), recognizer.supportsOnDeviceRecognition
        else { fail("unsupported") }
        if mode != "--listen" { reply("status", "installed") }
        let authorized = await withCheckedContinuation { continuation in
            SFSpeechRecognizer.requestAuthorization { continuation.resume(returning: $0 == .authorized) }
        }
        guard authorized else { fail("speech") }
        await askForMicrophone()
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        finishInput = { request.endAudio() }
        legacyTask = recognizer.recognitionTask(with: request) { result, error in
            let transcript = result?.bestTranscription.formattedString
            let final = result?.isFinal == true
            Task { @MainActor in
                if let transcript { self.heard(transcript) }
                if final || (error != nil && self.stopping) { self.complete() }
                if error != nil { fail("recognizer") }
            }
        }
        start { buffer in request.append(buffer) }
        // Keep the task and its delegate alive while main suspends.
        while true { try? await Task.sleep(for: .seconds(1)) }
    }
}

// Used only from the microphone's serial tap. The converter retains resampling
// state, and the analyzer owns each fresh output buffer after the tap returns.
private final class AudioConverter: @unchecked Sendable {
    private let output: AVAudioFormat
    private var converter: AVAudioConverter?

    init(output: AVAudioFormat) { self.output = output }

    func convert(_ buffer: AVAudioPCMBuffer) -> AVAudioPCMBuffer? {
        if converter?.inputFormat != buffer.format {
            converter = AVAudioConverter(from: buffer.format, to: output)
        }
        let frames = ceil(Double(buffer.frameLength) * output.sampleRate / buffer.format.sampleRate)
        guard let converter, let converted = AVAudioPCMBuffer(
            pcmFormat: output, frameCapacity: AVAudioFrameCount(frames) + 1
        ) else { fail("device") }
        var used = false
        let status = converter.convert(to: converted, error: nil) { _, state in
            if used {
                state.pointee = .noDataNow
                return nil
            }
            used = true
            state.pointee = .haveData
            return buffer
        }
        if status == .error { fail("device") }
        return converted.frameLength > 0 ? converted : nil
    }
}
