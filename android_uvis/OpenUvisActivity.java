package local.samsungshuttle.uvislauncher;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.*;
import org.json.JSONObject;

public final class OpenUvisActivity extends Activity {
    void launch(JSONObject data) {
        Intent app = getPackageManager().getLaunchIntentForPackage(Navigator.APP);
        if (app != null) {
            startActivity(app);
            if (data != null) Navigator.active.begin(data);
        } else Toast.makeText(this,"UVIS 설치를 확인하세요",1).show();
        finish();
    }
    public void onCreate(Bundle state) {
        super.onCreate(state);
        android.net.Uri uri = getIntent().getData();
        if (uri == null || !"samsungshuttle-uvis".equals(uri.getScheme()) || !"open".equals(uri.getHost())) { finish();return; }
        String raw = uri.getQueryParameter("trip");
        if (raw == null) { launch(null);return; }
        try {
            if (raw.length()>6000) throw new Exception();
            JSONObject j = new JSONObject(raw);
            String info="";
            for(String key:new String[]{"company","direction","day","route","departure","stop"}) {
                String value=j.getString(key);
                if(value.isEmpty() || value.length()>160 || value.matches("(?s).*[\\p{Cc}\\p{Cf}].*")) throw new Exception();
                info+=value+"\n";
            }
            if(!j.getString("departure").matches("([01][0-9]|2[0-3]):[0-5][0-9]") || j.getInt("order")<1) throw new Exception();
            setTitle("UVIS 정류장 이동");
            LinearLayout box=new LinearLayout(this);
            box.setOrientation(1);box.setPadding(40,30,40,30);
            TextView text=new TextView(this);
            text.setText(info+"\n승인한 이번 요청에만 UVIS 화면을 읽고 검색·선택합니다. 다른 앱으로 전환하면 중단됩니다.");
            box.addView(text);
            Button go=new Button(this);
            go.setText(Navigator.active==null?"접근성 설정 열기":"선택한 정류장으로 이동");
            go.setOnClickListener(v->{
                if(Navigator.active==null) {
                    startActivity(new Intent(android.provider.Settings.ACTION_ACCESSIBILITY_SETTINGS));
                    finish();
                } else launch(j);
            });
            box.addView(go);
            Button cancel=new Button(this);cancel.setText("취소");cancel.setOnClickListener(v->finish());box.addView(cancel);
            setContentView(box);
        } catch(Exception e){finish();}
    }
}
