package local.samsungshuttle.uvislauncher;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.*;
import org.json.JSONObject;

public final class OpenUvisActivity extends Activity {
    private TextView instructions;
    private Button go;
    private boolean openOnly;
    private Navigator displayedService;
    private long expires;
    private final Runnable expire = () -> {
        pending = null;
        Toast.makeText(this,"요청 시간이 지났습니다. 헬퍼에서 다시 선택하세요.",Toast.LENGTH_SHORT).show();
        finish();
    };
    @Override protected void onDestroy() {
        if (go != null) go.removeCallbacks(expire);
        super.onDestroy();
    }
    @Override protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        out.putLong("expires",expires);
    }
    private JSONObject pending;
    private String tripInfo = "";
    public void onResume() {
        super.onResume();
        if (instructions == null) return;
        boolean installed = getPackageManager().getLaunchIntentForPackage(Navigator.APP) != null;
        displayedService = Navigator.active;
        boolean ready = displayedService != null;
        instructions.setText(tripInfo + (installed ? "삼성통근버스 설치됨" : "삼성통근버스 설치 필요")
            + "\nUVIS 정류장 이동 · " + (ready ? "연결됨" : "연결되지 않음")
            + "\n\n접근성 서비스는 승인한 요청에 따라 UVIS 화면을 읽고 노선 검색과 정류장 선택을 수행합니다. 다른 앱으로 전환하면 이동이 중단됩니다. 접근성 설정에서 서비스를 끌 수 있습니다."
            + (!ready ? "\n\n접근성 → 설치된 앱 → UVIS 정류장 이동을 확인하세요. 보안 경고가 나오면 중단하세요."
               : pending == null ? "\n\n헬퍼에서 정류장 핀을 선택하고 ‘UVIS 정류장 자동 이동’을 누르세요." : ""));
        go.setEnabled(installed);
        go.setText(openOnly ? "삼성통근버스 열기" : !ready ? "접근성 설정 열기" : pending == null ? "닫기" : "선택한 정류장으로 이동");
    }
    void launch(JSONObject data) {
        Intent app = getPackageManager().getLaunchIntentForPackage(Navigator.APP);
        if (app != null) {
            try { startActivity(app); }
            catch (android.content.ActivityNotFoundException | SecurityException error) {
                Toast.makeText(this,"UVIS를 열 수 없습니다. 설치 및 실행 권한을 확인하세요.",Toast.LENGTH_LONG).show();
                finish();return;
            }
            if (data != null) displayedService.begin(data);
        } else Toast.makeText(this,"UVIS 설치를 확인하세요",1).show();
        finish();
    }
    public void onCreate(Bundle state) {
        super.onCreate(state);
        if (Navigator.active != null && Navigator.active.request != null)
            Navigator.active.stop("기존 이동 요청을 취소했습니다.");
        getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE);
        try {
            android.net.Uri uri = getIntent().getData();
            if (uri != null) {
                if (!Intent.ACTION_VIEW.equals(getIntent().getAction())
                        || !"samsungshuttle-uvis".equals(uri.getScheme())
                        || !"open".equals(uri.getEncodedAuthority())
                        || !"".equals(uri.getEncodedPath()) || uri.getFragment()!=null)
                    throw new IllegalArgumentException();
                String query = uri.getEncodedQuery();
                if (query == null) {
                    openOnly = true;
                } else {
                    if (query.length()>54005 || !query.startsWith("trip=") || query.contains("&"))
                        throw new IllegalArgumentException();
                    expires = state == null ? android.os.SystemClock.elapsedRealtime()+60000 : state.getLong("expires");
                    pending = TripRequest.parse(uri.getQueryParameter("trip"));
                    tripInfo = "60초 안에 이번 요청만 승인하세요.\n"
                        + pending.getString("company")+" · "+pending.getString("day")+" · "+pending.getString("direction")
                        + "\n노선 "+pending.getString("route")+"\n출발 "+pending.getString("departure")
                        + "\n"+pending.getInt("order")+"번 "+pending.getString("stop")+"\n\n";
                }
            }
            setTitle("UVIS BUS 실행 도우미 2.8");
            LinearLayout box=new LinearLayout(this);
            box.setOrientation(1);box.setPadding(40,30,40,30);
            instructions=new TextView(this);
            box.addView(instructions);
            go=new Button(this);
            go.setFilterTouchesWhenObscured(true);
            if (pending != null) go.postDelayed(expire, Math.max(0,expires-android.os.SystemClock.elapsedRealtime()));
            go.setOnClickListener(v->{
                if (!hasWindowFocus() || isFinishing()) return;
                if (openOnly) { launch(null); return; }
                if (pending != null && android.os.SystemClock.elapsedRealtime() >= expires) {
                    expire.run();return;
                }
                if (displayedService != Navigator.active) {
                    Toast.makeText(this,"연결 상태가 바뀌었습니다. 다시 확인하세요.",Toast.LENGTH_SHORT).show();
                    recreate();return;
                }
                if(Navigator.active==null) {
                    startActivity(new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS));
                } else if(pending==null) finish();
                else {
                    JSONObject approved = pending;
                    pending = null;
                    go.setEnabled(false);
                    launch(approved);
                }
            });
            box.addView(go);
            Button cancel=new Button(this);cancel.setText("취소");cancel.setOnClickListener(v->finish());box.addView(cancel);
            ScrollView scroll=new ScrollView(this);
            scroll.addView(box);
            setContentView(scroll);
        } catch(Exception e){ Toast.makeText(this,"잘못된 이동 요청입니다.",Toast.LENGTH_SHORT).show(); finish(); }
    }
}
