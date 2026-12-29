package local.samsungshuttle.voice;

import java.text.Normalizer;
import java.util.List;

public final class VoicePolicy {
    private VoicePolicy() {}

    // Plain constants: the bundled D8 8.2 crashes on parameter metadata that JDK 21 adds to enums.
    static final class Engine { static final int KEYBOARD = 0, ON_DEVICE = 1; }
    static final class Pack { static final int READY = 0, PENDING = 1, DOWNLOAD = 2, UNSUPPORTED = 3; }

    public static int engine(int sdk, boolean available) {
        return sdk >= 31 && available ? Engine.ON_DEVICE : Engine.KEYBOARD;
    }

    private static boolean korean(List<String> tags) {
        for (String tag : tags) if ("ko-KR".equalsIgnoreCase(tag)) return true;
        return false;
    }

    public static int pack(List<String> installed, List<String> pending, List<String> supported) {
        if (korean(installed)) return Pack.READY;
        if (korean(pending)) return Pack.PENDING;
        return korean(supported) ? Pack.DOWNLOAD : Pack.UNSUPPORTED;
    }

    public static String clean(String raw) {
        if (raw == null) return null;
        String s = Normalizer.normalize(raw, Normalizer.Form.NFKC);
        StringBuilder out = new StringBuilder();
        boolean space = false;
        for (int i = 0; i < s.length();) {
            int cp = s.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                space = out.length() != 0;
                continue;
            }
            int type = Character.getType(cp);
            if (type == Character.CONTROL || type == Character.FORMAT) continue;
            if (type == Character.SURROGATE) return null;
            if (space) out.append(' ');
            space = false;
            out.appendCodePoint(cp);
        }
        // Removing invisible characters can bring composing characters together.
        String result = Normalizer.normalize(out, Normalizer.Form.NFKC);
        int length = result.codePointCount(0, result.length());
        return length >= 1 && length <= 200 ? result : null;
    }

    // SpeechRecognizer.ERROR_* values, kept independent of android.jar.
    public static String error(int code) {
        switch (code) {
            case 1: return "연결 시간이 초과되었습니다.";
            case 2: return "연결 오류가 발생했습니다.";
            case 3: return "마이크를 사용할 수 없습니다.";
            case 4: return "음성 인식 서비스 오류입니다.";
            case 5: return "음성 인식 요청을 처리하지 못했습니다.";
            case 6: return "말소리가 들리지 않았습니다.";
            case 7: return "말씀을 알아듣지 못했습니다.";
            case 8: return "음성 인식기가 사용 중입니다.";
            case 9: return "마이크 권한이 없습니다.";
            case 10: return "요청이 많습니다. 잠시 후 다시 시도하세요.";
            case 11: return "음성 인식 서비스 연결이 끊겼습니다.";
            case 12: return "한국어 오프라인 음성 인식을 지원하지 않습니다.";
            case 13: return "한국어 오프라인 언어팩 필요";
            case 14: return "언어팩 지원 여부를 확인할 수 없습니다.";
            case 15: return "언어팩 다운로드 상태를 확인할 수 없습니다.";
            default: return "음성을 인식하지 못했습니다. 다시 시도하세요.";
        }
    }
}
