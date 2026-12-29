package local.samsungshuttle.voice;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.PersistableBundle;
import android.speech.RecognitionListener;
import android.speech.RecognitionSupport;
import android.speech.RecognitionSupportCallback;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;

public final class VoiceActivity extends Activity {
    private static final int MIC = 1;
    private static final String MANUAL = "키보드의 마이크로 입력하거나 직접 입력하세요.";
    private TextView status, partial;
    private EditText input;
    private Button speak, stop, download, copy;
    private SpeechRecognizer recognizer;
    private SpeechRecognizer downloader;
    private int generation;
    private boolean resumed, awaitingPermission, granted;
    private final Runnable timeout = () -> end("15초가 지나 중단했습니다. 다시 시도하세요.");

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        Intent intent = getIntent();
        if (!Intent.ACTION_VIEW.equals(intent.getAction())
                || !"samsungshuttle-voice://open".equals(intent.getDataString())) {
            finish();
            return;
        }
        setTitle("한국어 음성 입력");
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        box.setPadding(pad, pad, pad, pad);
        status = new TextView(this);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        box.addView(status);
        partial = new TextView(this);
        box.addView(partial);
        speak = button(box, "말하기", () -> begin(false));
        stop = button(box, "중지", this::stopListening);
        download = button(box, "언어팩 받기", () -> begin(true));
        input = new EditText(this);
        input.setHint("검색어를 확인하고 수정하세요 (1~200자)");
        input.setSaveEnabled(false);
        if (Build.VERSION.SDK_INT >= 26) {
            input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
            input.setImeOptions(EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        }
        Object retained = getLastNonConfigurationInstance();
        if (retained instanceof String) input.setText((String) retained);
        box.addView(input);
        TextView help = new TextView(this);
        help.setText(MANUAL + "\n키보드 음성 입력은 키보드 설정에 따라 서버를 사용할 수 있습니다."
                + "\n복사한 검색어를 브라우저 헬퍼에 붙여넣으세요.");
        box.addView(help);
        copy = button(box, "복사하고 돌아가기", this::copyText);
        button(box, "취소", this::finish);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        setContentView(scroll);
        end(available() ? "말하기를 누르면 기기에서 음성을 인식합니다." : "기기 내 음성 인식을 사용할 수 없습니다.");
    }

    private Button button(LinearLayout box, String label, Runnable action) {
        Button b = new Button(this);
        b.setText(label);
        b.setFilterTouchesWhenObscured(true);
        b.setOnClickListener(v -> {
            if (resumed && hasWindowFocus() && !isFinishing()) action.run();
        });
        box.addView(b);
        return b;
    }

    @Override public Object onRetainNonConfigurationInstance() {
        return input == null ? null : input.getText().toString();
    }

    private boolean available() {
        try {
            return VoicePolicy.engine(Build.VERSION.SDK_INT, Build.VERSION.SDK_INT >= 31
                    && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) == VoicePolicy.Engine.ON_DEVICE;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private boolean unlocked() {
        KeyguardManager keyguard = getSystemService(KeyguardManager.class);
        return resumed && !isFinishing() && hasWindowFocus() && keyguard != null
                && !keyguard.isKeyguardLocked() && !keyguard.isDeviceLocked();
    }

    private void begin(boolean modelOnly) {
        if (recognizer != null || awaitingPermission || !unlocked()) return;
        if (Build.VERSION.SDK_INT < 31 || !available()) {
            end("기기 내 음성 인식을 사용할 수 없습니다.");
            return;
        }
        if (!modelOnly && checkSelfPermission(Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            awaitingPermission = true;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC);
            return;
        }
        releaseDownloader();
        int id = ++generation;
        try {
            recognizer = SpeechRecognizer.createOnDeviceSpeechRecognizer(this);
            Intent request = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ko-KR")
                    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            if (modelOnly) {
                if (Build.VERSION.SDK_INT >= 33) {
                    recognizer.triggerModelDownload(request);
                    // The service may still be binding when the request returns.
                    downloader = recognizer;
                    recognizer = null;
                }
                end("언어팩 다운로드를 요청했습니다. 설치 후 말하기를 누르세요.");
                return;
            }
            speak.setEnabled(false);
            copy.setEnabled(false);
            input.setEnabled(false);
            download.setVisibility(View.GONE);
            status.setText("한국어 지원 확인 중");
            status.postDelayed(timeout, 15000);
            if (Build.VERSION.SDK_INT >= 33) {
                Support.check(this, id, request);
            } else {
                listen(id, request);
            }
        } catch (RuntimeException e) {
            end(modelOnly ? "언어팩을 요청하지 못했습니다. 다시 시도하세요." : VoicePolicy.error(5));
        }
    }

    private static final class Support implements RecognitionSupportCallback {
        private final VoiceActivity owner;
        private final int id;
        private final Intent request;

        private Support(VoiceActivity owner, int id, Intent request) {
            this.owner = owner;
            this.id = id;
            this.request = request;
        }

        static void check(VoiceActivity owner, int id, Intent request) {
            owner.recognizer.checkRecognitionSupport(request, owner.getMainExecutor(),
                    new Support(owner, id, request));
        }

        @Override public void onSupportResult(RecognitionSupport support) {
            if (!owner.current(id)) return;
            switch (VoicePolicy.pack(support.getInstalledOnDeviceLanguages(),
                    support.getPendingOnDeviceLanguages(), support.getSupportedOnDeviceLanguages())) {
                case VoicePolicy.Pack.READY: owner.listen(id, request); break;
                case VoicePolicy.Pack.DOWNLOAD:
                    owner.end(VoicePolicy.error(13));
                    owner.download.setVisibility(View.VISIBLE);
                    break;
                case VoicePolicy.Pack.PENDING: owner.end("한국어 언어팩 다운로드 중입니다. 완료 후 다시 시도하세요."); break;
                default: owner.end(VoicePolicy.error(12));
            }
        }

        @Override public void onError(int code) {
            if (owner.current(id)) owner.end(VoicePolicy.error(code));
        }
    }

    private boolean current(int id) {
        return generation == id && recognizer != null && resumed && !isFinishing();
    }

    private void listen(int id, Intent request) {
        if (!current(id)) return;
        if (!unlocked()) {
            end("잠금을 해제하고 말하기를 다시 누르세요.");
            return;
        }
        status.setText("듣는 중");
        stop.setVisibility(View.VISIBLE);
        stop.setEnabled(true);
        try {
            recognizer.setRecognitionListener(new Listener(this, id));
            recognizer.startListening(request);
        } catch (RuntimeException e) {
            end(VoicePolicy.error(5));
        }
    }

    // Named class: the bundled D8 8.2 also crashes on JDK 21 anonymous classes.
    private static final class Listener implements RecognitionListener {
        private final VoiceActivity owner;
        private final int id;

        Listener(VoiceActivity owner, int id) {
            this.owner = owner;
            this.id = id;
        }

        @Override public void onReadyForSpeech(Bundle params) {}
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rms) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEvent(int event, Bundle params) {}
        @Override public void onEndOfSpeech() {
            if (owner.current(id)) owner.waiting();
        }
        @Override public void onError(int code) {
            if (owner.current(id)) owner.end(VoicePolicy.error(code));
        }
        @Override public void onPartialResults(Bundle data) {
            if (owner.current(id)) owner.partial.setText(first(data));
        }
        @Override public void onResults(Bundle data) {
            if (!owner.current(id)) return;
            String value = first(data);
            if (value == null || value.trim().isEmpty()) {
                owner.end(VoicePolicy.error(7));
                return;
            }
            owner.end("인식 결과를 확인하고 수정하세요.");
            owner.input.setText(value);
            owner.input.setSelection(owner.input.length());
        }
    }

    private static String first(Bundle data) {
        ArrayList<String> list = data == null ? null :
                data.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return list == null || list.isEmpty() ? null : list.get(0);
    }

    private void waiting() {
        stop.setEnabled(false);
        status.setText("인식 결과를 기다리는 중");
    }

    private void stopListening() {
        if (recognizer == null) return;
        waiting();
        try {
            recognizer.stopListening();
        } catch (RuntimeException e) {
            end(VoicePolicy.error(5));
        }
    }

    private void releaseDownloader() {
        dispose(downloader);
        downloader = null;
    }

    private void release() {
        ++generation;
        if (status != null) status.removeCallbacks(timeout);
        SpeechRecognizer old = recognizer;
        recognizer = null;
        dispose(old);
    }

    private static void dispose(SpeechRecognizer old) {
        if (old != null) {
            try { old.cancel(); } catch (RuntimeException ignored) {}
            try { old.destroy(); } catch (RuntimeException ignored) {}
        }
    }

    private void end(String message) {
        release();
        status.setText(message);
        partial.setText("");
        speak.setEnabled(Build.VERSION.SDK_INT >= 31);
        stop.setVisibility(View.GONE);
        download.setVisibility(View.GONE);
        input.setEnabled(true);
        copy.setEnabled(true);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != MIC || !awaitingPermission) return;
        awaitingPermission = false;
        granted = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
        if (granted) continueAfterPermission();
        else end(VoicePolicy.error(9));
    }

    private void continueAfterPermission() {
        if (granted && resumed && hasWindowFocus()) {
            granted = false;
            begin(false);
        }
    }

    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) continueAfterPermission();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        continueAfterPermission();
    }

    @Override protected void onPause() {
        resumed = false;
        releaseDownloader();
        granted = false;
        if (recognizer != null) end("음성 인식을 중단했습니다.");
        else release();
        super.onPause();
    }

    @Override protected void onDestroy() {
        releaseDownloader();
        release();
        super.onDestroy();
    }

    private void copyText() {
        String value = VoicePolicy.clean(input.getText().toString());
        if (value == null) {
            input.setError("검색어를 1~200자로 입력하세요.");
            return;
        }
        ClipData clip = ClipData.newPlainText("검색어", value);
        if (Build.VERSION.SDK_INT >= 33) {
            PersistableBundle extras = new PersistableBundle();
            extras.putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true);
            clip.getDescription().setExtras(extras);
        }
        try {
            getSystemService(ClipboardManager.class).setPrimaryClip(clip);
            finish();
        } catch (RuntimeException e) {
            status.setText("복사하지 못했습니다. 다시 시도하세요.");
        }
    }
}
