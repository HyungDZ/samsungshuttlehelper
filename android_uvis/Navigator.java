package local.samsungshuttle.uvislauncher;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityEvent;
import android.os.*;
import android.widget.Toast;
import org.json.JSONObject;
import java.util.*;

public final class Navigator extends AccessibilityService implements Runnable {
    static final String APP="kr.co.s1.uvisgen";
    static Navigator active;
    final Handler handler=new Handler(Looper.getMainLooper());
    JSONObject request;
    long deadline;
    int stage,steps,order;
    int waits, taps, picks;
    String lastRow;
    void awaitScreen(){

        check(++waits<=6);
    }
    AccessibilityNodeInfo root;
    public void onServiceConnected(){active=this;}
    public void onAccessibilityEvent(AccessibilityEvent event){}
    public void onInterrupt(){stop("");}
    public void onDestroy(){stop("");active=null;super.onDestroy();}
    void begin(JSONObject j){
        stop(""); request=j;
        deadline=SystemClock.elapsedRealtime()+90000;stage=steps=waits=taps=picks=0;lastRow=null;
        handler.postDelayed(this,2300);
    }
    void stop(String msg){
        handler.removeCallbacks(this);request=null;root=null;lastRow=null;
        if(!msg.isEmpty())Toast.makeText(this,msg,Toast.LENGTH_LONG).show();
    }
    String q(String k){return request.optString(k);}
    String text(AccessibilityNodeInfo n){return n==null||n.getText()==null?"":n.getText().toString().trim();}
    List<AccessibilityNodeInfo> nodes(AccessibilityNodeInfo n,String id){
        return n.findAccessibilityNodeInfosByViewId((id.contains(":")?"":APP+":id/")+id);
    }
    AccessibilityNodeInfo get(AccessibilityNodeInfo n,String id){
        List<AccessibilityNodeInfo> list=nodes(n,id);
        return list.size()==1?list.get(0):null;
    }
    AccessibilityNodeInfo get(String id){return get(root,id);}
    AccessibilityNodeInfo exact(String label){
        AccessibilityNodeInfo hit=null;
        for(AccessibilityNodeInfo n:root.findAccessibilityNodeInfosByText(label))
            if(text(n).replace(" ","").equals(label.replace(" ",""))){
                if(hit!=null)return null;
                hit=n;
            }
        return hit;
    }
    void check(boolean b){if(!b)throw new IllegalStateException();}
    void click(AccessibilityNodeInfo n,int next){
        while(n!=null&&!n.isClickable()) n=n.getParent();
        check(n!=null&&n.isVisibleToUser()&&n.performAction(AccessibilityNodeInfo.ACTION_CLICK));
        stage=next;
    }
    void scroll(String id){
        List<AccessibilityNodeInfo> list=nodes(root,id);
        if(list.isEmpty()){awaitScreen();return;}
        AccessibilityNodeInfo n=list.get(0);
        while(n!=null&&!n.isScrollable())n=n.getParent();
        check(n!=null&&n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD));
    }
    public void run(){
        try{
            if(request==null)return;
            if(SystemClock.elapsedRealtime()>=deadline ||
                    getSystemService(android.app.KeyguardManager.class).isKeyguardLocked()
                    || !getSystemService(PowerManager.class).isInteractive()){
                stop("화면 잠금 또는 시간 초과로 이동을 중단했습니다.");return;
            }
            root=getRootInActiveWindow();
            check(++steps<=90);
            if(root==null)awaitScreen();
            else {
                if(!APP.contentEquals(root.getPackageName())){
                    stop("다른 화면으로 전환되어 이동을 중단했습니다.");return;
                }
                for (AccessibilityNodeInfo node : root.findAccessibilityNodeInfosByText("만료")) {
                    String message = text(node);
                    if (message.contains("만료") && (message.contains("접속") ||
                            message.contains("로그인") || message.contains("세션"))) {
                        stop("UVIS 접속이 만료됐습니다. 다시 로그인한 뒤 헬퍼에서 같은 회차로 재시도하세요.");
                        return;
                    }
                }
                int previous=stage;
                step();
                if(stage!=previous)waits=0;
            }
            root=null;
            if(request!=null)handler.postDelayed(this,1900);
        }catch(Exception e){stop("UVIS 화면 확인 필요 · "+stage+"단계에서 중단");}
    }
    AccessibilityNodeInfo tab(AccessibilityNodeInfo n){
        if(n==null)return null;
        String id=n.getViewIdResourceName();
        if(id!=null&&id.startsWith(APP+":id/btn_")&&text(n).replace(" ","").equals(q("day")))return n;
        for(int i=0;i<n.getChildCount();i++){
            AccessibilityNodeInfo t=tab(n.getChild(i));
            if(t!=null)return t;
        }
        return null;
    }
    String keyword(){
        String route=q("route");
        String suffix=route.substring(route.lastIndexOf(']')+1).trim();
        if(route.contains("]") && suffix.endsWith(q("departure")) && suffix.length()>5) return suffix.substring(0,suffix.length()-5).trim();
        return suffix.length()>5?suffix:route;
    }
    void step(){
        String dep=q("departure"),dir=q("direction");
        check(dir.equals("출근")||dir.equals("퇴근"));
        switch(stage){
        case 0:
            AccessibilityNodeInfo menu=get(dir.equals("출근")?"rLayoutGoWorkSearch":"rLayoutOffWorkSearch");
            if(menu!=null)click(menu,1);
            else if(get("btnHome")!=null)click(get("btnHome"),0);
            else if(steps<5)click(get("btnBack"),0);
            else check(false);
            break;
        case 1:
            AccessibilityNodeInfo company=get(get("spin_company"),"android:id/text1");
            if(!text(company).equals(q("company"))){click(get("spin_company"),2);break;}
            if(text(get("tvStartTime")).compareTo(dep)>0){click(get("tvStartTime"),10);break;}
            if(text(get("tvEndTime")).compareTo(dep)<0){click(get("tvEndTime"),11);break;}
            click(get("radioRouteName"),3);break;
        case 10:case 11:
            root.refresh();
            List<AccessibilityNodeInfo> wheels=nodes(root,"android:id/numberpicker_input");
            check(wheels.size()==2);
            for(AccessibilityNodeInfo wheel:wheels)wheel.refresh();
            // The search filter only needs to include the run. Keep the exact
            // timestamp for the result card and the departure selector.
            String shown=text(wheels.get(0))+":"+text(wheels.get(1));
            check(shown.matches("[0-9]{2}:[0-9]{2}"));
            if(stage==10?shown.compareTo(dep)<=0:shown.compareTo(dep)>=0){
                click(get("android:id/button1"),1);break;
            }
            int hour=Integer.parseInt(dep.substring(0,2));
            if(text(wheels.get(0)).equals(dep.substring(0,2))){
                if(stage==10 && hour>0) dep=String.format(Locale.ROOT,"%02d:00",hour-1);
                if(stage==11 && hour<23) dep=String.format(Locale.ROOT,"%02d:59",hour+1);
            }
            for(int i=0;i<2;i++){
                int max=i==0?24:60;
                int delta=(Integer.parseInt(dep.substring(i*3,i*3+2))-Integer.parseInt(text(wheels.get(i)))+max)%max;
                if(delta!=0){
                    int sign=delta<=max/2?1:-1;
                    AccessibilityNodeInfo picker=wheels.get(i).getParent();
                    String adjacent=String.format(Locale.ROOT,"%02d",(Integer.parseInt(text(wheels.get(i)))+sign+max)%max);
                    AccessibilityNodeInfo target=null;
                    for(int k=0;k<picker.getChildCount();k++){
                        AccessibilityNodeInfo child=picker.getChild(k);
                        if(adjacent.equals(text(child))&&child.isClickable())target=child;
                    }
                    int next=(i==0&&(delta==1||delta==max-1)&&
                        (stage==10?text(wheels.get(1)).compareTo(dep.substring(3))<=0:
                                   text(wheels.get(1)).compareTo(dep.substring(3))>=0))?12:stage;
                    if(target!=null)click(target,next);
                    else {
                        picker.performAction(sign>0?4096:8192);
                        stage=next;
                    }
                    return;
                }
            }
            click(get("android:id/button1"),1);break;
        case 12:
            // The search form rechecks the actual range before submitting.
            click(get("android:id/button1"),1);break;
        case 2:click(exact(q("company")),1);break;
        case 3:
            Bundle args=new Bundle();
            args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,keyword());
            check(get("edt_search_keyword").performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args));
            stage=4;break;
        case 4:
            check(text(get("edt_search_keyword")).equals(keyword()));
            click(get("btn_search"),5);break;
        case 5:
            if(text(get("tvMessage")).contains("조회된 결과가 없습니다")){
                stop("조회된 회차가 없습니다. 운행일과 노선명을 확인하세요.");break;
            }
            check(text(get("tvBusType")).contains(dir));
            AccessibilityNodeInfo day=tab(root);
            check(day!=null&&day.getViewIdResourceName().startsWith(APP+":id/btn_"));
            if(!day.isSelected()){click(day,5);break;}
            AccessibilityNodeInfo hit=null;
            for(AccessibilityNodeInfo card:nodes(root,"lLayout_item")){
                if(!text(get(card,"tvRouteName")).equals(q("route"))||!text(get(card,"tvStartTime")).equals(dep))continue;
                String[] names=text(get(card,"txtStationList")).split(",");
                List<String> kept=new ArrayList<>();
                int candidateOrder=0;
                for(int i=0;i<names.length;i++){
                    String name=names[i].trim();
                    if(request.optBoolean("segment")&&name.matches("^(온양|아산)캠퍼스.*"))continue;
                    kept.add(name);
                    if(kept.size()==request.optInt("order"))candidateOrder=i+1;
                }
                // Commas inside station names are not stop boundaries. Verify the
                // exact name against the numbered list before tapping any row.
                if(candidateOrder<=0||!android.text.TextUtils.join(",",kept).replace(" ","").equals(q("summary").replace(" ","")))continue;
                if(hit!=null){
                    stop("노선명, 출발 시각, 정류장 목록이 같은 회차가 여러 개입니다. UVIS에서 직접 선택하세요.");
                    return;
                }
                order=candidateOrder;
                hit=get(card,"btnShowRoute");check(hit!=null);
            }
            if(hit==null)scroll("btnShowRoute");else click(hit,6);
            break;
        case 6:
            if(!root.refresh()||get("btnRouteList")==null){awaitScreen();break;}
            if(!text(get("tvRouteName")).equals(q("route"))){
                awaitScreen();break;
            }
            if(lastRow==null){
                lastRow="detail";
                break;
            }
            try{click(get("btnRouteList"),7);lastRow=null;}
            catch(IllegalStateException ex){awaitScreen();}
            break;
        case 7:
            if(!root.refresh()){awaitScreen();break;}
            List<AccessibilityNodeInfo> rows=nodes(root,"txtTop");
            if(rows.isEmpty()){awaitScreen();break;}
            AccessibilityNodeInfo picker=get("spinStartTime");
            if(picker!=null&&!dep.equals(text(get(picker,"android:id/text1")))){
                if(get(picker,"android:id/text1")==null){awaitScreen();break;}
                check(++picks<=2);click(picker,8);break;
            }
            for(AccessibilityNodeInfo row:rows){
                if(text(row).replace(" ","").equals(order+"."+q("stop").replace(" ",""))){
                    String key=text(row);
                    if(!key.equals(lastRow)){lastRow=key;return;}
                    check(++taps<=3);
                    if(!row.refresh()||!key.equals(text(row))){awaitScreen();return;}
                    try{click(row,9);}
                    catch(IllegalStateException ex){awaitScreen();}
                    return;
                }
            }
            if(lastRow!=null){awaitScreen();break;}
            scroll("txtTop");break;
        case 8:
            AccessibilityNodeInfo option=null, first=null;
            for(AccessibilityNodeInfo item:nodes(root,"android:id/text1")){
                if(!item.isVisibleToUser()||!text(item).matches("[0-9]{2}:[0-9]{2}"))continue;
                if(first==null)first=item;
                if(dep.equals(text(item))){
                    if(option!=null){stop("출발 시각 "+dep+"이 여러 개입니다. UVIS에서 직접 선택하세요.");return;}
                    option=item;
                }
            }
            if(first==null||get("spinStartTime")!=null){awaitScreen();break;}
            if(option!=null){click(option,7);break;}
            boolean earlier=dep.compareTo(text(first))<0;
            while(first!=null&&!first.isScrollable())first=first.getParent();
            if(first==null||!first.performAction(earlier ? AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                                                        : AccessibilityNodeInfo.ACTION_SCROLL_FORWARD))
                stop("출발 시각 "+dep+"을 찾지 못했습니다. UVIS에서 회차를 확인하세요.");
            break;
        case 9:
            if(!nodes(root,"txtTop").isEmpty()){
                awaitScreen();
                stage=7;break;
            }
            if(get("btnRouteList")==null){awaitScreen();break;}
            check(get("btnRouteList")!=null&&text(get("tvRouteName")).equals(q("route")));

            AccessibilityNodeInfo selected=get("tvSearchString");
            if(selected!=null && selected.isVisibleToUser() && !text(selected).isEmpty()){
                boolean same=text(selected).replace(" ","").equals(q("stop").replace(" ",""));
                stop(same ? "지도 정류장명 일치 · "+order+"번 "+q("stop")
                          : "지도 표시명과 요청한 정류장이 다릅니다. 직접 대조하세요.");
            }else if(waits<3)awaitScreen();
            else stop("노선 지도 열림 · "+order+"번 "+q("stop")+" 선택 여부를 확인하세요.");
            break;
        }
    }
}
