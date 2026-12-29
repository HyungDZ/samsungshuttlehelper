package local.samsungshuttle.voice;

import java.util.Collections;
import java.util.List;

public final class VoicePolicyTest {
    static void check(Object actual, Object expected) {
        if (expected == null ? actual != null : !expected.equals(actual))
            throw new AssertionError("expected " + expected + ", got " + actual);
    }

    public static void main(String[] args) {
        check(VoicePolicy.clean(null), null);
        check(VoicePolicy.clean(" \n\t\u200b\u202e"), null);
        check(VoicePolicy.clean("  Ａ１２　가\t\n  나\u00a0다  "), "A12 가 나 다");
        check(VoicePolicy.clean("가\u0000\u007f\u200d나\u202e"), "가나");
        check(VoicePolicy.clean("\u1100\u200b\u1161"), "가");
        check(VoicePolicy.clean("\ud800"), null);
        String limit = new String(new char[199]).replace('\0', '가') + "😀";
        check(VoicePolicy.clean(limit), limit);
        check(VoicePolicy.clean(limit + "가"), null);
        check(VoicePolicy.engine(23, true), VoicePolicy.Engine.KEYBOARD);
        check(VoicePolicy.engine(30, true), VoicePolicy.Engine.KEYBOARD);
        check(VoicePolicy.engine(31, true), VoicePolicy.Engine.ON_DEVICE);
        check(VoicePolicy.engine(33, false), VoicePolicy.Engine.KEYBOARD);
        check(VoicePolicy.engine(34, true), VoicePolicy.Engine.ON_DEVICE);

        List<String> ko = Collections.singletonList("ko-kr");
        List<String> other = Collections.singletonList("en-US");
        check(VoicePolicy.pack(ko, ko, ko), VoicePolicy.Pack.READY);
        check(VoicePolicy.pack(other, ko, ko), VoicePolicy.Pack.PENDING);
        check(VoicePolicy.pack(other, other, ko), VoicePolicy.Pack.DOWNLOAD);
        check(VoicePolicy.pack(other, other, other), VoicePolicy.Pack.UNSUPPORTED);

        String[] keywords = {"연결 시간", "연결 오류", "마이크", "서비스 오류", "요청을",
                "말소리", "알아듣지", "사용 중", "권한", "요청이 많", "끊겼", "지원하지",
                "언어팩 필요", "지원 여부", "다운로드 상태"};
        for (int i = 0; i < keywords.length; i++)
            check(VoicePolicy.error(i + 1).contains(keywords[i]), true);
        check(VoicePolicy.error(999).contains("다시 시도"), true);
    }
}
