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
    static final long INITIAL_DELAY_MS=140L;
    static final long LAUNCH_GRACE_MS=4500L;
    static final long STAGE_TIMEOUT_MS=12000L;
    static final long EVENT_DEBOUNCE_MS=70L;
    static final long SET_TEXT_STEP_MS=100L;
    static final long FAST_STEP_MS=140L;
    static final long WHEEL_STEP_MS=170L;
    static final long NAV_STEP_MS=210L;
    static final long SCROLL_STEP_MS=210L;
    static final long POLL_MS=160L;
    static Navigator active;
    final Handler handler=new Handler(Looper.getMainLooper());
    JSONObject request;
    long deadline, launchDeadline, stageEnteredAt, stageDeadline;
    long nextAllowedAt, scheduledAt, nextDelay;
    int stage, actions, order;
    int taps, picks, backClicks, detailRetries;
    boolean enteredApp, daySwitched;
    String lastRow;
    void awaitScreen(){
        check(SystemClock.elapsedRealtime()<stageDeadline);
        nextDelay=POLL_MS;
        nextAllowedAt=SystemClock.elapsedRealtime()+60L;
    }
    AccessibilityNodeInfo root;
    public void onServiceConnected(){active=this;}
    public void onAccessibilityEvent(AccessibilityEvent event){
        if(request==null)return;
        long now=SystemClock.elapsedRealtime();
        long delay=Math.max(EVENT_DEBOUNCE_MS, nextAllowedAt-now);
        long target=now+delay;
        if(scheduledAt==0L || target<scheduledAt){
            schedule(delay);
        }
    }
    public void onInterrupt(){stop("");}
    public void onDestroy(){stop("");active=null;super.onDestroy();}
    void schedule(long delayMs){
        long clamped=Math.max(50L, delayMs);
        scheduledAt=SystemClock.elapsedRealtime()+clamped;
        handler.removeCallbacks(this);
        handler.postDelayed(this, clamped);
    }
    void begin(JSONObject j){
        stop(""); request=j;
        long now=SystemClock.elapsedRealtime();
        deadline=now+90000L;
        launchDeadline=now+LAUNCH_GRACE_MS;
        stageEnteredAt=now;
        stageDeadline=now+STAGE_TIMEOUT_MS;
        nextAllowedAt=now+80L;
        scheduledAt=0L;
        nextDelay=INITIAL_DELAY_MS;
        stage=actions=order=taps=picks=backClicks=detailRetries=0;
        enteredApp=daySwitched=false;
        lastRow=null;
        schedule(INITIAL_DELAY_MS);
    }
    void stop(String msg){
        handler.removeCallbacks(this);request=null;root=null;lastRow=null;scheduledAt=0L;
        if(!msg.isEmpty())Toast.makeText(this,msg,Toast.LENGTH_LONG).show();
    }
    String q(String k){return request.optString(k);}
    String text(AccessibilityNodeInfo n){return n==null||n.getText()==null?"":n.getText().toString().trim();}
    List<AccessibilityNodeInfo> nodes(AccessibilityNodeInfo n,String id){
        return n.findAccessibilityNodeInfosByViewId((id.contains(":")?"":APP+":id/")+id);
    }
    AccessibilityNodeInfo get(AccessibilityNodeInfo n,String id){
        if(n==null)return null;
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
    void click(AccessibilityNodeInfo n,int next,long delayMs){
        while(n!=null&&!n.isClickable()) n=n.getParent();
        check(n!=null&&n.isVisibleToUser()&&n.performAction(AccessibilityNodeInfo.ACTION_CLICK));
        actions++;
        stage=next;
        nextDelay=delayMs;
        nextAllowedAt=SystemClock.elapsedRealtime()+Math.min(delayMs, 90L);
    }
    void scroll(String id){
        List<AccessibilityNodeInfo> list=nodes(root,id);
        if(list.isEmpty()){awaitScreen();return;}
        AccessibilityNodeInfo n=list.get(0);
        while(n!=null&&!n.isScrollable())n=n.getParent();
        check(n!=null&&n.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD));
        actions++;
        stageDeadline=SystemClock.elapsedRealtime()+STAGE_TIMEOUT_MS;
        nextDelay=SCROLL_STEP_MS;
        nextAllowedAt=SystemClock.elapsedRealtime()+120L;
    }
    public void run(){
        scheduledAt=0L;
        try{
            if(request==null)return;
            long now=SystemClock.elapsedRealtime();
            if(now>=deadline ||
                    getSystemService(android.app.KeyguardManager.class).isKeyguardLocked()
                    || !getSystemService(PowerManager.class).isInteractive()){
                stop("화면 잠금 또는 시간 초과로 이동을 중단했습니다.");return;
            }
            root=getRootInActiveWindow();
            check(actions<=90);
            nextDelay=POLL_MS;
            if(root==null){
                if(!enteredApp && now>=launchDeadline){
                    stop("다른 화면으로 전환되어 이동을 중단했습니다.");return;
                }
                awaitScreen();
            } else {
                CharSequence pkg=root.getPackageName();
                if(!APP.contentEquals(pkg)){
                    if(enteredApp || now>=launchDeadline){
                        stop("다른 화면으로 전환되어 이동을 중단했습니다.");return;
                    }
                    // Still transitioning out of the launcher activity into UVIS BUS.
                    nextDelay=120L;
                    nextAllowedAt=now+60L;
                } else {
                    if(!enteredApp){
                        enteredApp=true;
                        stageEnteredAt=now;
                        stageDeadline=now+STAGE_TIMEOUT_MS;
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
                    if(stage!=previous){
                        long doneAt=SystemClock.elapsedRealtime();
                        stageEnteredAt=doneAt;
                        stageDeadline=doneAt+STAGE_TIMEOUT_MS;
                    }
                }
            }
            root=null;
            if(request!=null)schedule(nextDelay);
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
    void setKeyword(){
        AccessibilityNodeInfo edit=get("edt_search_keyword");
        if(edit==null){awaitScreen();return;}
        Bundle args=new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE,keyword());
        check(edit.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT,args));
        actions++;
        stage=4;
        nextDelay=SET_TEXT_STEP_MS;
        nextAllowedAt=SystemClock.elapsedRealtime()+70L;
    }
    void step(){
        String dep=q("departure"),dir=q("direction");
        check(dir.equals("출근")||dir.equals("퇴근"));
        switch(stage){
        case 0: {
            AccessibilityNodeInfo menu=get(dir.equals("출근")?"rLayoutGoWorkSearch":"rLayoutOffWorkSearch");
            if(menu!=null)click(menu,1,NAV_STEP_MS);
            else if(get("btnHome")!=null)click(get("btnHome"),0,NAV_STEP_MS);
            AccessibilityNodeInfo back=get("btnBack");
            if(back!=null){check(backClicks++<4);click(back,0,NAV_STEP_MS);}
            else awaitScreen();
            break;
        }
        case 1: {
            AccessibilityNodeInfo spin=get("spin_company");
            AccessibilityNodeInfo startTime=get("tvStartTime");
            AccessibilityNodeInfo endTime=get("tvEndTime");
            if(spin==null||startTime==null||endTime==null){awaitScreen();break;}
            AccessibilityNodeInfo company=get(spin,"android:id/text1");
            if(company==null){awaitScreen();break;}
            if(!text(company).equals(q("company"))){click(spin,2,FAST_STEP_MS);break;}
            if(text(startTime).compareTo(dep)>0){click(startTime,10,FAST_STEP_MS);break;}
            if(text(endTime).compareTo(dep)<0){click(endTime,11,FAST_STEP_MS);break;}
            AccessibilityNodeInfo radio=get("radioRouteName");
            if(radio==null){awaitScreen();break;}
            if(!radio.isChecked()||get("edt_search_keyword")==null){
                click(radio,3,FAST_STEP_MS);break;
            }
            stage=3;
            setKeyword();
            break;
        }
        case 10:case 11: {
            root.refresh();
            List<AccessibilityNodeInfo> wheels=nodes(root,"android:id/numberpicker_input");
            if(wheels.size()!=2){awaitScreen();break;}
            for(AccessibilityNodeInfo wheel:wheels)wheel.refresh();
            // The search filter only needs to include the run. Keep the exact
            // timestamp for the result card and the departure selector.
            String shown=text(wheels.get(0))+":"+text(wheels.get(1));
            if(!shown.matches("[0-9]{2}:[0-9]{2}")){awaitScreen();break;}
            if(stage==10?shown.compareTo(dep)<=0:shown.compareTo(dep)>=0){
                AccessibilityNodeInfo ok=get("android:id/button1");
                if(ok==null){awaitScreen();break;}
                click(ok,1,FAST_STEP_MS);break;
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
                    if(target!=null){
                        click(target,next,WHEEL_STEP_MS);
                        stageDeadline=SystemClock.elapsedRealtime()+STAGE_TIMEOUT_MS;
                    } else {
                        picker.performAction(sign>0?4096:8192);
                        actions++;
                        stage=next;
                        stageDeadline=SystemClock.elapsedRealtime()+STAGE_TIMEOUT_MS;
                        nextDelay=WHEEL_STEP_MS;
                        nextAllowedAt=SystemClock.elapsedRealtime()+100L;
                    }
                    return;
                }
            }
            AccessibilityNodeInfo ok=get("android:id/button1");
            if(ok==null){awaitScreen();break;}
            click(ok,1,FAST_STEP_MS);break;
        }
        case 12: {
            // The search form rechecks the actual range before submitting.
            AccessibilityNodeInfo ok=get("android:id/button1");
            if(ok==null){awaitScreen();break;}
            click(ok,1,FAST_STEP_MS);break;
        }
        case 2: {
            AccessibilityNodeInfo item=exact(q("company"));
            if(item==null){awaitScreen();break;}
            click(item,1,FAST_STEP_MS);break;
        }
        case 3:
            setKeyword();
            break;
        case 4: {
            AccessibilityNodeInfo edit=get("edt_search_keyword");
            AccessibilityNodeInfo search=get("btn_search");
            if(edit==null||search==null){awaitScreen();break;}
            if(!text(edit).equals(keyword())){
                if(SystemClock.elapsedRealtime()-stageEnteredAt<1000L){awaitScreen();break;}
                check(false);
            }
            daySwitched=false;
            click(search,5,NAV_STEP_MS);break;
        }
        case 5: {
            if(text(get("tvMessage")).contains("조회된 결과가 없습니다")){
                stop("조회된 회차가 없습니다. 운행일과 노선명을 확인하세요.");break;
            }
            AccessibilityNodeInfo busType=get("tvBusType");
            AccessibilityNodeInfo day=tab(root);
            if(busType==null||day==null){awaitScreen();break;}
            check(text(busType).contains(dir));
            check(day.getViewIdResourceName().startsWith(APP+":id/btn_"));
            if(!day.isSelected()){
                daySwitched=true;
                click(day,5,NAV_STEP_MS);
                stageDeadline=SystemClock.elapsedRealtime()+STAGE_TIMEOUT_MS;
                break;
            }
            if(daySwitched){
                // Give the newly selected day tab one brief beat to swap out the previous day's cards.
                daySwitched=false;
                nextDelay=220L;
                nextAllowedAt=SystemClock.elapsedRealtime()+160L;
                break;
            }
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
            if(hit==null)scroll("btnShowRoute");else{detailRetries=0;lastRow=null;click(hit,6,NAV_STEP_MS);}
            break;
        }
        case 6: {
            if(!root.refresh()||get("btnRouteList")==null){awaitScreen();break;}
            if(!text(get("tvRouteName")).equals(q("route"))){
                awaitScreen();break;
            }
            if(!"detail".equals(lastRow)){
                lastRow="detail";
                nextDelay=150L;
                nextAllowedAt=SystemClock.elapsedRealtime()+120L;
                break;
            }
            try{click(get("btnRouteList"),7,NAV_STEP_MS);lastRow=null;}
            catch(IllegalStateException ex){awaitScreen();}
            break;
        }
        case 7: {
            if(!root.refresh()){awaitScreen();break;}
            List<AccessibilityNodeInfo> rows=nodes(root,"txtTop");
            if(rows.isEmpty()){
                AccessibilityNodeInfo listBtn=get("btnRouteList");
                if(listBtn!=null && SystemClock.elapsedRealtime()-stageEnteredAt>=900L && detailRetries<2){
                    detailRetries++;
                    try{
                        click(listBtn,7,NAV_STEP_MS);
                        stageEnteredAt=SystemClock.elapsedRealtime();
                        stageDeadline=stageEnteredAt+STAGE_TIMEOUT_MS;
                        break;
                    }catch(IllegalStateException ex){}
                }
                awaitScreen();break;
            }
            AccessibilityNodeInfo picker=get("spinStartTime");
            if(picker!=null&&!dep.equals(text(get(picker,"android:id/text1")))){
                if(get(picker,"android:id/text1")==null){awaitScreen();break;}
                check(++picks<=2);click(picker,8,FAST_STEP_MS);break;
            }
            for(AccessibilityNodeInfo row:rows){
                if(text(row).replace(" ","").equals(order+"."+q("stop").replace(" ",""))){
                    String key=text(row);
                    if(!key.equals(lastRow)){
                        lastRow=key;
                        nextDelay=120L;
                        nextAllowedAt=SystemClock.elapsedRealtime()+90L;
                        return;
                    }
                    check(++taps<=3);
                    if(!row.refresh()||!key.equals(text(row))){awaitScreen();return;}
                    try{click(row,9,NAV_STEP_MS);}
                    catch(IllegalStateException ex){awaitScreen();}
                    return;
                }
            }
            if(lastRow!=null){awaitScreen();break;}
            scroll("txtTop");break;
        }
        case 8: {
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
            if(option!=null){click(option,7,FAST_STEP_MS);break;}
            boolean earlier=dep.compareTo(text(first))<0;
            while(first!=null&&!first.isScrollable())first=first.getParent();
            if(first==null||!first.performAction(earlier ? AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
                                                        : AccessibilityNodeInfo.ACTION_SCROLL_FORWARD))
                stop("출발 시각 "+dep+"을 찾지 못했습니다. UVIS에서 회차를 확인하세요.");
            else{
                actions++;
                stageDeadline=SystemClock.elapsedRealtime()+STAGE_TIMEOUT_MS;
                nextDelay=SCROLL_STEP_MS;
                nextAllowedAt=SystemClock.elapsedRealtime()+120L;
            }
            break;
        }
        case 9: {
            if(!nodes(root,"txtTop").isEmpty()){
                if(SystemClock.elapsedRealtime()-stageEnteredAt<800L){
                    awaitScreen();break;
                }
                stage=7;
                nextDelay=POLL_MS;
                break;
            }
            if(get("btnRouteList")==null){awaitScreen();break;}
            if(!text(get("tvRouteName")).equals(q("route"))){awaitScreen();break;}

            AccessibilityNodeInfo selected=get("tvSearchString");
            if(selected!=null && selected.isVisibleToUser() && !text(selected).isEmpty()){
                boolean same=text(selected).replace(" ","").equals(q("stop").replace(" ",""));
                stop(same ? "지도 정류장명 일치 · "+order+"번 "+q("stop")
                          : "지도 표시명과 요청한 정류장이 다릅니다. 직접 대조하세요.");
            }else if(SystemClock.elapsedRealtime()-stageEnteredAt<2500L)awaitScreen();
            else stop("노선 지도 열림 · "+order+"번 "+q("stop")+" 선택 여부를 확인하세요.");
            break;
        }
        }
    }
}
