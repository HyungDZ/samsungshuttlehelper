/* Pure Korean shuttle voice query parser and timetable resolver. */
(function (global) {
  const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
  const OVERNIGHT_END = 3 * 60; // Boardings before 03:00 can belong to the previous service day.
  // Same grouping as ShuttleMobileModel: both Cheonan companies are searched together.
  const CHEONAN = "천안 통합";
  const CHEONAN_MEMBERS = ["천안", "삼성전자 천안"];
  const DEFAULT_WORKPLACES = [CHEONAN, "기흥"];
  const membersOf = (name) => name === CHEONAN ? CHEONAN_MEMBERS : [name];

  // Common spoken abbreviations for shuttle stops.
  const STOP_ALIASES = [
    ["고터", "고속터미널"],
    ["설대입구", "서울대입구"],
    ["남터", "남부터미널"],
    ["동터", "동서울터미널"],
  ];

  const KOREAN_HOURS = [
    ["스물다섯", 25], ["스물넷", 24], ["스물네", 24], ["스물셋", 23], ["스물세", 23],
    ["스물둘", 22], ["스물두", 22], ["스물하나", 21], ["스물한", 21], ["스물", 20], ["스무", 20],
    ["열아홉", 19], ["열여덟", 18], ["열여덜", 18], ["열일곱", 17], ["열여섯", 16],
    ["열다섯", 15], ["열넷", 14], ["열네", 14], ["열셋", 13], ["열세", 13],
    ["열둘", 12], ["열두", 12], ["열하나", 11], ["열한", 11], ["열", 10],
    ["아홉", 9], ["여덟", 8], ["여덜", 8], ["일곱", 7], ["여섯", 6],
    ["다섯", 5], ["네", 4], ["세", 3], ["두", 2], ["한", 1], ["영", 0], ["공", 0],
    ["이십구", 29], ["이십팔", 28], ["이십칠", 27], ["이십육", 26], ["이십오", 25],
    ["이십사", 24], ["이십삼", 23], ["이십이", 22], ["이십일", 21], ["이십", 20],
    ["십구", 19], ["십팔", 18], ["십칠", 17], ["십육", 16], ["십오", 15],
    ["십사", 14], ["십삼", 13],
  ];
  const KOREAN_HOUR_PATTERN = KOREAN_HOURS.map(([word]) => word).join("|");

  const SINO_DIGITS = { 영: 0, 공: 0, 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 륙: 6, 칠: 7, 팔: 8, 구: 9 };
  const SINO_EXIT_NUMBERS = new Map([
    ["일", 1], ["이", 2], ["삼", 3], ["사", 4], ["오", 5],
    ["육", 6], ["륙", 6], ["칠", 7], ["팔", 8], ["구", 9], ["십", 10],
    ["십일", 11], ["십이", 12], ["십삼", 13], ["십사", 14], ["십오", 15],
    ["십육", 16], ["십칠", 17], ["십팔", 18], ["십구", 19], ["이십", 20],
    ["이십일", 21], ["이십이", 22], ["이십삼", 23], ["이십사", 24], ["이십오", 25],
    ["이십육", 26], ["이십칠", 27], ["이십팔", 28], ["이십구", 29],
  ]);

  const FILLER_TOKENS = new Set([
    "셔틀", "셔틀버스", "통근버스", "통근", "버스", "버스편", "차", "차량",
    "노선", "회차", "시간표", "정류장", "정류소", "승강장",
    "찾아줘", "찾아줘요", "찾아주세요", "찾아", "찾고", "찾으려", "찾을",
    "알려줘", "알려줘요", "알려주세요", "보여줘", "보여줘요", "보여주세요",
    "검색해줘", "검색해주세요", "검색", "조회해줘", "조회", "확인해줘", "확인",
    "있어", "있어요", "있나요", "있을까", "있을까요", "있는", "있나",
    "줘", "줘요", "주세요", "부탁해", "부탁해요", "좀", "한번", "혹시", "제발",
    "가는", "가고", "가려고", "가는데", "갈", "오는", "오려고",
    "타는", "타고", "타려고", "타는데", "탈", "탑승", "탑승하는", "승차", "승차하는",
    "하차", "내리는", "내릴", "출발", "출발하는", "지나는", "지나가는",
    "하는", "할", "하고", "하는데", "하려고", "근처", "근처에서", "주변", "주변에서",
    "쪽", "쪽에서", "쪽으로", "앞", "앞에서", "앞으로", "건너편", "건너편에서",
    "부근", "방향", "방면", "행", "에서", "으로", "로", "부터", "까지",
    "에", "은", "는", "이", "가", "을", "를", "도", "만", "요",
    "아니", "아니면", "말고", "또는", "혹은",
    "저는", "나는", "제가", "내가", "우리", "회사", "사업장",
    // Hesitations, sentence endings and other speech left over once the values are taken out.
    "어", "음", "그", "저", "아", "네", "예", "응", "저기", "이제", "근데", "그런데", "그럼", "그러면", "그리고", "그냥", "당연히",
    "이나", "이랑", "이요", "이야", "야", "이고", "고", "인데", "인데요", "이거든", "이거든요", "거든", "이지", "이죠", "이에요", "예요", "입니다", "이면", "면",
    "거", "것", "거야", "거지", "거고", "건데", "건데요", "거든요", "걸로", "그러는데", "그래서",
    "해", "해줘", "해요", "돼", "돼요", "되나", "되나요", "되는데", "어때", "어때요", "좋겠어", "좋겠어요", "싶어", "싶은데",
    "탈게", "탈게요", "탈래", "탈라고", "탈거야", "탈건데", "타야", "바꿔", "바꿔줘", "바꿔주세요", "바꿀래", "바꿀게",
    "오전", "오후", "아침", "새벽", "낮", "저녁", "밤", "오전에", "오후에", "아침에", "새벽에", "낮에", "저녁에", "밤에",
    // The same words as recognizers tend to spell them.
    "서틀", "셔를", "셔플", "샤틀", "셔터", "셔틀뻐스", "서틀버스", "셔틀버쓰", "셔플버스", "통근뻐스", "통근버쓰", "뻐스", "버쓰", "보스", "노성", "시간포",
    "찾아죠", "차자줘", "차자", "찾아조", "찾아줄래", "찾아봐", "찾아봐줘", "찾아바", "알려죠", "알려조", "알려줄래", "보여죠", "보여조", "보여줄래", "검색해죠", "검색해조",
    "다음", "이번", "주", "주말", "주말에", "집", "집에서", "셔츠", "나", "사이", "아니다", "한", "취소", "알려", "있었나", "전화해",
  ]);

  const NON_STOP_RESPONSES = new Set([
    "음", "어", "그", "저", "글쎄", "글쎄요", "몰라", "몰라요", "모르겠어", "모르겠어요",
    "잘모르겠어", "잘모르겠어요", "아무거나", "아무거나요", "그냥", "그냥요",
    "네", "예", "응", "아니", "아니요", "아뇨", "괜찮아", "괜찮아요",
    "고마워", "고마워요", "감사합니다", "알겠어", "알겠어요", "알겠습니다",
    "미안해요", "죄송해요", "ㅋㅋ", "ㅎㅎ", "뭐라고", "뭐라고요", "취소", "취소해줘",
  ]);

  const STOP_PARTICLE_CHARS = "에은는을를요";
  const STOP_RO_BASES = [
    "역", "터미널", "입구", "사거리", "삼거리", "오거리", "단지", "아파트",
    "학교", "병원", "시장", "마트", "공원", "타운", "시티", "센터",
    "프라자", "플라자", "사옥", "회관", "구청", "시청", "출구",
  ];
  const STOP_SUFFIX_REGEX = /(?:역|터미널|정류장|정류소|승강장|아파트|단지|사거리|삼거리|오거리|시청|구청|입구|학교|병원|시장|타운|마을|공원|출구)$/;
  const HOLIDAY_REGEX = /(?:임시\s*공휴일|대체\s*공휴일|대체\s*휴일|공휴일|휴일|연휴|빨간\s*날|패밀리\s*데이|디데이|명절|설날|추석|크리스마스|성탄절|어린이날|현충일|광복절|개천절|한글날|삼일절|(?<![가-힣])신정(?=$|[\s.,?!~·\-]|에|은|는|연휴|날)|부처님\s*오신\s*날|석가탄신일)/g;
  const PROTECTED_STOP_REGEX = /(?:천안\s*아산역|천안(?:역|시청|구청|고속터미널|시외버스터미널|종합터미널|터미널|종합운동장|유통단지|삼거리|오거리|사거리|의료원|중앙시장|시장|ic)|기흥(?:역|구청|터미널|호수|ic)|온양(?:온천역|역|시외버스터미널|고속터미널|터미널|관광호텔|우체국|시청|사거리|삼거리|오거리|아파트|단지))/gi;
  // "반" is half past unless it starts a place name such as 반포, 반월 or 반도아파트.
  const HALF = "반(?!포|월|여|석|송|곡|계|도(?!착)|야(?=[가-힣])|정(?!도))";
  const TIME_BOUNDARY_END = "(?=$|[\\s.,?!~·\\-]|쯤|경|정도|무렵|전후|가량|즈음|이후|이전|전에|전(?!자|후)|후|넘어|지나|부터|까지|에서|에|사이|도착|출근|퇴근)";
  const TIME_TOKEN_REGEX = new RegExp(
    "(?:(?<=^|[\\s.,?!~·\\-])(약|대략)\\s*)?" +
    "(?:(오전|오후|아침|새벽|낮|저녁|밤)\\s*)?" +
    "(?:(약|대략)\\s*)?" +
    "(?:" +
      `(정오|자정)(?:\\s*(${HALF}))?` +
      "|(?<!\\d)(\\d{1,2})\\s*:\\s*(\\d{2})(?!\\d)" +
      `|(?:(?<!\\d)(\\d{1,2})|(${KOREAN_HOUR_PATTERN}))\\s*시(?!간|청|장|민|내|외|티|설|작|험|계|대|점|각|합)` +
      `(?:\\s*(?:(${HALF})|(정각)${TIME_BOUNDARY_END}|(?<!\\d)(\\d{1,3})\\s*분|([영공일이삼사오육륙칠팔구십]{1,4})\\s*분))?` +
    ")",
    "g"
  );

  const EDGE = "(?=$|[\\s.,?!~·\\-])";
  const HEAD = "(?<=^|[\\s.,?!~·\\-])";
  const ENDINGS = "이에요|예요|이거든요?|이야|이고요?|이면|이지요?|이죠|인데요?|이요|입니다|으로요?|은|는|면|고|요";
  const NOT_OK = "안\\s*(?:돼|되)(?:요|는데|고|니까|지)?";
  const NEGATOR = `(?:말고(?:는|요)?|아니고요?|아니라|아니야|아니에요|아니지|아니요|아닌데|빼고|${NOT_OK}|안\\s*(?:하고|해요?|할래|할\\s*거야|함|합니다))`;
  const NEGATABLE = [
    "(?:(?:이번|다다음|다음)\\s*주\\s*)?[일월화수목금토]요일",
    "내일\\s*모레|그글피|글피|모레|내일|오늘",
    "\\d{1,2}\\s*월\\s*\\d{1,2}\\s*일",
    `${TIME_TOKEN_REGEX.source}(?:\\s*(?:쯤|경|정도|무렵|이후|이전|전|부터|까지))?`,
    "(?:\\d{1,2}|[일이삼사오육칠팔구십]{1,3})\\s*번(?:\\s*출구)?",
    "(?:삼성\\s*)?(?:전자|sdi|에스디아이)\\s*(?:천안|기흥|온양)|(?:천안|기흥|온양)\\s*(?:삼성\\s*)?(?:전자|sdi|에스디아이)",
    "출근|퇴근",
    "[^\\s.,?!~·]+?",
  ].join("|");
  const NEGATED_REGEX = new RegExp(
    `${HEAD}(?<value>${NEGATABLE})(?:\\s*(?:하는|가는|타는|오는))?(?:\\s*(?:거|것|차|버스|셔틀|편|쪽))?`
    + `(?:에서는|에서|에는|으로는|으로|은|는|이|가|에|로)?\\s*${NEGATOR}${EDGE}`, "gi");
  // Speech recognizers often return these for the few words every search needs.
  // They are replaced without asking, so only whole words count, and words with a likely meaning of
  // their own here (최근, 매일, 통근, 시흥, 정자역) must stay out. Words that are ordinary elsewhere need a neighbour.
  const WORD_END = "(?=$|[\\s.,?!~·\\-]|(?:에서는|에서|으로는|으로|이요|이에요|이야|이고|인데요?|행|에|요|은|는)(?![가-힣]))";
  const WAY_END = `(?:${WORD_END}|(?=하|할|해|합|버스|셔틀|차(?![가-힣])|길(?![가-힣])))`;
  const ABOUT_SOUND = "즘|쯥|쭘|쯔음|쯈|틈|증|짬"; // 쯤
  const HOUR_AHEAD = `(?=에?\\s*(?:\\d{1,2}|${KOREAN_HOUR_PATTERN}|[일이삼사오육칠팔구십]{1,2}|내|새|쎄|뚜|투)\\s*[시씨쉬:])`;
  const MERIDIEM = "오전|오후|아침|새벽|저녁|낮|밤";
  // Only after a real time, so 곡반정동 or 수원시 stay as they are.
  const SAID_HOUR = `(?:(?<!\\d)\\d{1,2}|(?<![가-힣])(?:${KOREAN_HOUR_PATTERN}))\\s*시`;
  const SAID_TIME = `(${SAID_HOUR}(?:\\s*(?:반|(?:\\d{1,2}|[일이삼사오육칠팔구십]{1,3})\\s*분))?)`;
  const EXIT_SOUND = "(?:출구|출고|출국|출꾸|출규|출두|출부|출그|축구|줄구|충구|춤구|술구|철구|출구역)";
  const NUMBER_SOUND = { 일: 1, 이: 2, 삼: 3, 상: 3, 산: 3, 사: 4, 오: 5, 육: 6, 유: 6, 융: 6, 칠: 7, 친: 7, 팔: 8, 발: 8, 파: 8, 구: 9, 십: 10 };
  const word = (sounds, target, end = WORD_END) => [new RegExp(`${HEAD}(?:${sounds})${end}`, "g"), target];
  const hour = (sounds, target) => [new RegExp(`(?<![가-힣])(?:${sounds})(?=\\s*[시씨쉬](?:$|[^가-힣]|쯤|${ABOUT_SOUND}|반|에|이|까|부|정|전|후|요))`, "g"), target];
  const MISHEARD = [
    // endings
    [/(?<=[가-힣])(?:에써|애서|애써|에섯)(?=$|[\s.,?!~])/g, "에서"],
    [/(?<![가-힣])(?:처나|천아|처아|전아)네서(?=$|[\s.,?!~])/g, "천안에서"],
    // workplaces
    word("천한|전안|처난|천난|첨안|청안|찬안|천완|처안|천암|천앙|천얀|천환|천만|전한|청한|춘안|존안|선안|천안안", "천안", `(?:${WORD_END}|(?=출|퇴|퇘))`),
    word("기응|기흉|기훙|기홍|기형|기능|긴흥|키흥|지흥|기흔|기흠|기흑|기횽|기흡|기읍|기웅|기엉|기훔|귀흥|긔흥|김흥|끼흥|키응|지응|깅흥|기흥흥", "기흥", `(?:${WORD_END}|(?=출|퇴|퇘))`),
    word("온냥|오냥|온앙|옹양|온얀|온녕|온양양", "온양"),
    [new RegExp(`${HEAD}(?:삼송|삼선|삼정|상성|삼상|쌈성|삼승|삼생)\\s?(?=전자|sdi|에스|디스플레이)`, "gi"), "삼성"],
    [new RegExp(`${HEAD}(?:삼성\\s?(?:전차|전저|젼자|천자|존자|점자|전자자)|삼성정자)${WORD_END}`, "g"), "삼성전자"],
    [/(?<![a-z가-힣])(?:s\s*[.]?\s*d\s*[.]?\s*i|sti|sbi|sd\s*아이|s\s*디\s*아이)(?![a-z])/gi, "에스디아이"],
    [/(?<![가-힣])(?:삼성\s*)?(?:애스|엑스|에쓰|에수|에스|에즈)\s*(?:디|티|지|비|띠|뒤)\s*(?:아이|아히|아위|하이|이이)/g, (all) => (all.startsWith("삼성") ? "삼성 " : "") + "에스디아이"],
    // directions
    [new RegExp(`(?:${HEAD}|(?<=천안|기흥|온양|전자|에스디아이|에서))(?:출군|출금|출긴|출건|출끈|출큰|출급|출곤|출균|출글|출간|추근|충근|축근|춘근|줄근|철근|철군|술근|총근|츌근)${WAY_END}`, "g"), "출근"],
    [new RegExp(`(?:${HEAD}|(?<=천안|기흥|온양|전자|에스디아이|에서))(?:퇴군|퇴권|퇴금|퇴긴|퇴건|퇴끈|퇴큰|퇴급|퇴곤|퇴균|퇴글|퇴극|퇴간|태근|테근|태군|테군|되근|튀근|티근|대근|뒤근|퇘근|투근|회근)${WAY_END}`, "g"), "퇴근"],
    // days
    word("네일|래일|레일|냬일|내일일", "내일"),
    [new RegExp(`${HEAD}내 일(?=\\s*(?:${MERIDIEM}|\\d|출근|퇴근))`, "g"), "내일"],
    word("모례|모뢰|머레|모레레", "모레"),
    word("오눌|오널|오늘늘|오늘를", "오늘"),
    [/(?<![가-힣])(?:다움|다은|다믐|따음)\s*(?=주|달)/g, "다음 "],
    [/(?<=이번|다음)\s*(?:쥬|쭈)(?=\s|[월화수목금토일])/g, " 주"],
    [/(?<![가-힣])(?:워료|원요|월료|월용|월여|월효|워요)일/g, "월요일"],
    [/(?<![가-힣])(?:하요|화료|와요|화용|화여|화효)일/g, "화요일"],
    [/(?<![가-힣])(?:쑤요|스요|소요|수료|수용|수여|수효)일/g, "수요일"],
    [/(?<![가-힣])(?:모교|목교|몽요|목용|목욕|목여|목효|모요)일/g, "목요일"],
    [/(?<![가-힣])(?:그묘|금뇨|근요|그뇨|금용|금여|금효|금료|긍요)일/g, "금요일"],
    [/(?<![가-힣])(?:도요|토용|토료|토여|토효|또요)일/g, "토요일"],
    [/(?<![가-힣])(?:이료|일료|이려|일용|일여|일효)일/g, "일요일"],
    // times
    // Hours first: a misheard 아침 is recognised by the hour after it.
    hour("열\\s?(?:란|안|항)|여란|여한", "열한"),
    hour("열\\s?(?:뚜|도|투)|여두|여뚜", "열두"),
    hour("다섣|다섰|다썻|다써|다서|타섯|다섭|따섯", "다섯"),
    hour("여섣|여섰|여서|여썻|여써|녀섯|여석|여섭", "여섯"),
    hour("일굽|일꼽|일겁|일콥|일곡|일곤|일고|일곱곱|이곱", "일곱"),
    hour("여덥|여들|여덞|여덟덟|여더|여덕|여덤|려덟", "여덟"),
    hour("아홈|아옵|아웁|아호|아홀|아혹|아홉홉|하홉", "아홉"),
    [new RegExp(`${HEAD}(?:오존|오젼|오천|오정|오전전|어전|우전)${HOUR_AHEAD}`, "g"), "오전"],
    [new RegExp(`${HEAD}(?:오호|오우|오흐|어후|오유|오휴|우후|오후후)${HOUR_AHEAD}`, "g"), "오후"],
    [new RegExp(`${HEAD}(?:아친|아츰|아짐|아팀|아칩|아참|앗침|아침침)${HOUR_AHEAD}`, "g"), "아침"],
    [new RegExp(`${HEAD}(?:저넉|저녘|전역|저역|저냑|정녁|전녁|저녁녁)${HOUR_AHEAD}`, "g"), "저녁"],
    [new RegExp(`${HEAD}(?:새벅|세벽|새벼|세벅|새백)${HOUR_AHEAD}`, "g"), "새벽"],
    [new RegExp(`(${MERIDIEM})(에?\\s*)(내|새|쎄|뚜|투)(?=\\s*[시씨쉬](?:$|[^가-힣]|쯤|${ABOUT_SOUND}|반|에))`, "g"),
      (_, half, gap, sound) => half + gap + ({ 내: "네", 새: "세", 쎄: "세", 뚜: "두", 투: "두" })[sound]],
    // "오전 칠시": the other way of counting is only used for hours by mistake.
    [new RegExp(`(${MERIDIEM})(에?\\s*)(십이|십일|십|구|팔|칠|육|오|사|삼|이)\\s*[시씨쉬](?=$|[^가-힣]|쯤|${ABOUT_SOUND}|반|에)`, "g"),
      (_, half, gap, number) => `${half}${gap}${parseSinoMinute(number)}시`],
    [new RegExp(`((?<!\\d)\\d{1,2}|(?<![가-힣])(?:${KOREAN_HOUR_PATTERN}))\\s*(?:씨|쉬|씩)(?=$|[\\s.,?!~]|쯤|${ABOUT_SOUND}|반|에|이후|이전)`, "g"), "$1시"],
    [new RegExp(`(${SAID_HOUR})\\s*(?:방|빵|반반)(?=$|[\\s.,?!~]|쯤|${ABOUT_SOUND}|에|이요|요)`, "g"), "$1 반"],
    [new RegExp(`(${SAID_HOUR}\\s*(?:\\d{1,2}|[이삼사오]?십[일이삼사오육칠팔구]?|오))\\s*(?:뿐|붐|푼)(?=$|[\\s.,?!~]|쯤|${ABOUT_SOUND}|에|이요|요)`, "g"), "$1분"],
    [new RegExp(`${SAID_TIME}\\s*(?:${ABOUT_SOUND})(?=$|[\\s.,?!~]|에|이요|요)`, "g"), "$1쯤"],
    [new RegExp(`${SAID_TIME}\\s*(?:정두|전도|점도)(?=$|[\\s.,?!~]|에|요)`, "g"), "$1 정도"],
    // exits: "일본 출구" is 1번 출구
    [new RegExp(`(?<![가-힣])(십?)([일이삼상산사오육유융칠친팔발파구십])\\s*(?:번|본|범|벌|버|변|뻔)\\s*${EXIT_SOUND}(?=$|[\\s.,?!~]|에서|앞|쪽|요|이요)`, "g"),
      (_, ten, digit) => `${(ten ? 10 : 0) + NUMBER_SOUND[digit]}번 출구`],
    [new RegExp(`(\\d{1,2})\\s*(?:번|본|범|벌|버|변|뻔)\\s*${EXIT_SOUND}(?=$|[\\s.,?!~]|에서|앞|쪽|요|이요)`, "g"), "$1번 출구"],
  ];
  const SPEECH_REWRITES = [
    [/(?<![가-힣])낼(?=$|[\s.,?!~]|은|부터|\d|아침|오전|오후|저녁|새벽|밤)/g, "내일"],
    [/(?<![가-힣])(내일\s*)?모래(?=$|[\s.,?!~]|는|부터)/g, "$1모레"],
    [/([일월화수목금토])욜/g, "$1요일"],
    [/(?<![가-힣])(다)?담\s*주/g, "$1다음 주"],
    [/(이번|다음)\s*(?:주\s*(?:의|중에?|에)|주말에?)\s*(?=[일월화수목금토]요일)/g, "$1 주 "],
    [/(?<![가-힣])(?:담달|내달)/g, "다음 달"],
    [/이번\s*달\s*(?=\d)/g, ""],
    [/에스\s*디\s*아이|에스디\s*아이/g, "에스디아이"],
    [/(?<=^|\s)(?<!삼성\s*)전자(?=$|[\s.,?!]|요|이요|로|이에요|예요)/g, "삼성전자"],
    [/(오전|오후|아침|새벽|저녁|낮|밤)에\s+(?=\d|[가-힣]{1,4}\s*시)/g, "$1 "],
    [/몇\s*시(?:쯤|에|야|예요|인지|지|인가요?|\s*(?:차|버스))*/g, " "],
    // "Not before 7" means after 7, and "must not pass 7" means before 7.
    [new RegExp(`(시|반|분)\\s*(?:이전|전)(?:에는|엔|에|은)?\\s*${NOT_OK}`, "g"), "$1 이후 "],
    [new RegExp(`(시|반|분)\\s*(?:(?:이후|후)(?:에는|엔|에|로는|는)?|(?:을|를|은|는)?\\s*넘(?:으면|어서는|어선))\\s*${NOT_OK}`, "g"), "$1 이전 "],
    [/(시|반|분)(?:은|는|을|를)?\s*(?:넘어야|지나야)\s*(?:돼|되|해|함)(?:요|는데)?/g, "$1 이후 "],
    [/(시|반)\s*전(?:까지|에는|엔)/g, "$1 이전 "],
    [new RegExp(`(시|반|분|정각)(?:${ENDINGS})${EDGE}`, "g"), "$1 "],
    [new RegExp(`(시|반|분|정각)\\s*(쯤|경|정도|무렵|이후|이전|전|까지|부터)(?:에)?(?:${ENDINGS})${EDGE}`, "g"), "$1 $2 "],
    [new RegExp(`${HEAD}집(?:에|으로)?\\s*(?:갈라고|갈라|갈래|갈게|갈|가는|가려고|가려는데|가야|가고|가)(?:\\s*(?:건데|거야|거지|거|해|돼|되는데|싶어))?요?${EDGE}`, "g"), " 퇴근 "],
    [new RegExp(`${HEAD}회사(?:에|로)?\\s*(?:갈라고|갈라|갈래|갈게|갈|가는|가려고|가려는데|가야|가고|가)(?:\\s*(?:건데|거야|거지|거|해|돼|되는데|싶어))?요?${EDGE}`, "g"), " 출근 "],
  ];
  const DAY_COUNTS = { 하루: 1, 이틀: 2, 사흘: 3, 나흘: 4, 일주일: 7 };
  const DATE_WORD = /내일|모레|글피|오늘|요일|\d\s*일(?!\s*번)|어제|다음\s*(?:주|달)|(?:하루|이틀|사흘|나흘|일주일)\s*(?:뒤|후)/;

  const normalizeKey = (value) => String(value || "").toLowerCase().replace(/\s+/g, "");
  const defaultWorkplaceLabel = (name) => name === CHEONAN ? "천안 (삼성SDI·삼성전자)" : ["기흥", "천안"].includes(name) ? `삼성SDI ${name}` : name;
  const pad2 = (n) => String(n).padStart(2, "0");

  function validNow(now) {
    return now instanceof Date && Number.isFinite(now.getTime()) ? now : new Date();
  }

  function kstParts(now) {
    const dt = new Date(validNow(now).getTime() + KST_OFFSET_MS);
    return {
      year: dt.getUTCFullYear(),
      month: dt.getUTCMonth() + 1,
      day: dt.getUTCDate(),
      weekday: dt.getUTCDay(),
      hour: dt.getUTCHours(),
      minute: dt.getUTCMinutes(),
    };
  }

  function formatDate(year, month, day) {
    return `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
  }

  function parseIsoDate(iso) {
    if (typeof iso !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    return isValidCalendarDate(year, month, day) ? { year, month, day } : null;
  }

  function isValidCalendarDate(year, month, day) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const dt = new Date(Date.UTC(year, month - 1, day));
    return dt.getUTCFullYear() === year && dt.getUTCMonth() + 1 === month && dt.getUTCDate() === day;
  }

  function addDays(iso, delta) {
    const p = parseIsoDate(iso);
    if (!p) return null;
    const dt = new Date(Date.UTC(p.year, p.month - 1, p.day + delta));
    return formatDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  }

  function weekdayOf(iso) {
    const p = parseIsoDate(iso);
    if (!p) return null;
    return new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  }

  function dateLabel(iso) {
    const p = parseIsoDate(iso);
    if (!p) return String(iso || "");
    const w = WEEKDAYS[weekdayOf(iso)];
    return `${p.month}월 ${p.day}일 ${w}요일`;
  }

  function fullDateLabel(iso, refYear) {
    const p = parseIsoDate(iso);
    if (!p) return String(iso || "");
    const base = dateLabel(iso);
    return refYear != null && p.year !== refYear ? `${p.year}년 ${base}` : base;
  }

  function validHHMM(value) {
    return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : "";
  }

  function hhmmToMin(hhmm) {
    const v = validHHMM(hhmm);
    if (!v) return null;
    return Number(v.slice(0, 2)) * 60 + Number(v.slice(3, 5));
  }

  function formatHHMM(totalMinutes) {
    const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(wrapped / 60))}:${pad2(wrapped % 60)}`;
  }

  function kstEpochMinutes(isoDate, hhmm) {
    const p = parseIsoDate(isoDate);
    const v = validHHMM(hhmm);
    if (!p || !v) return null;
    const hour = Number(v.slice(0, 2));
    const minute = Number(v.slice(3, 5));
    return Math.floor(Date.UTC(p.year, p.month - 1, p.day, hour, minute) / 60000) - 540;
  }

  function nowEpochMinutes(now) {
    return Math.floor(validNow(now).getTime() / 60000);
  }

  function buildTime(targetMin, kind) {
    const target = formatHHMM(targetMin);
    if (kind === "approx") {
      return { start: formatHHMM(targetMin - 30), end: formatHHMM(targetMin + 30), target, kind: "approx" };
    }
    if (kind === "after") {
      return { start: target, end: formatHHMM(targetMin + 120), target, kind: "after" };
    }
    if (kind === "before") {
      return { start: formatHHMM(targetMin - 120), end: target, target, kind: "before" };
    }
    return { start: formatHHMM(targetMin - 10), end: formatHHMM(targetMin + 10), target, kind: "exact" };
  }

  function normalizeInput(raw) {
    if (typeof raw !== "string") return { ok: false, reason: "type", text: "" };
    const cleaned = raw
      .normalize("NFKC")
      .replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleaned) return { ok: false, reason: "empty", text: "" };
    if (cleaned.length > 200) return { ok: false, reason: "too_long", text: "" };
    return { ok: true, reason: "", text: cleaned };
  }

  function textErrorQuery(message) {
    return {
      text: "",
      date: null,
      time: null,
      direction: null,
      workplace: null,
      stop: null,
      exit: null,
      questions: [{ field: "text", message, options: [] }],
    };
  }

  function cloneQuestion(q) {
    return {
      field: q.field,
      message: q.message,
      options: (q.options || []).map((opt) => ({
        label: opt.label,
        patch: clonePatch(opt.patch),
      })),
    };
  }

  function clonePatch(patch) {
    if (!patch || typeof patch !== "object") return {};
    const copy = { ...patch };
    if (patch.time && typeof patch.time === "object") copy.time = { ...patch.time };
    if (Array.isArray(patch.stationNames)) copy.stationNames = [...patch.stationNames];
    return copy;
  }

  function cloneQuery(query) {
    const copy = {
      ...query,
      time: query.time ? { ...query.time } : null,
      questions: (query.questions || []).map(cloneQuestion),
    };
    if (Array.isArray(query.stationNames)) copy.stationNames = [...query.stationNames];
    return copy;
  }

  function overlaps(spans, start, end) {
    return spans.some((span) => start < span.end && end > span.start);
  }

  function addSpan(spans, start, end) {
    if (end > start) spans.push({ start, end });
  }

  function isStartBoundary(text, spans, index) {
    if (index <= 0) return true;
    const ch = text[index - 1];
    if (/[\s.,?!~·\-()]/.test(ch)) return true;
    return spans.some((span) => span.end === index);
  }

  function findMatches(text, regex) {
    regex.lastIndex = 0;
    const results = [];
    let m;
    while ((m = regex.exec(text)) !== null) {
      results.push({ match: m, start: m.index, end: m.index + m[0].length });
      if (m[0].length === 0) regex.lastIndex += 1;
    }
    return results;
  }

  function nextMonthSameDay(year, month, day) {
    const nextY = month === 12 ? year + 1 : year;
    const nextM = month === 12 ? 1 : month + 1;
    return isValidCalendarDate(nextY, nextM, day) ? formatDate(nextY, nextM, day) : null;
  }

  function buildDateQuestionOptions(primaryDates, todayIso, tomorrowIso, refYear) {
    const seen = new Set();
    const options = [];
    const pushIso = (iso) => {
      if (!iso || seen.has(iso)) return;
      seen.add(iso);
      const prefix = iso === todayIso ? "오늘 " : iso === tomorrowIso ? "내일 " : "";
      const label = prefix ? `${prefix}(${fullDateLabel(iso, refYear)})` : fullDateLabel(iso, refYear);
      options.push({ label, patch: { date: iso } });
    };
    for (const iso of primaryDates) pushIso(iso);
    pushIso(todayIso);
    pushIso(tomorrowIso);
    return options;
  }

  function parseKoreanHour(word) {
    for (const [k, v] of KOREAN_HOURS) {
      if (word === k) return v;
    }
    return null;
  }

  function parseSinoMinute(word) {
    if (!word) return null;
    if (Object.prototype.hasOwnProperty.call(SINO_DIGITS, word)) return SINO_DIGITS[word];
    const m = /^(이|삼|사|오|육|칠|팔|구)?십(일|이|삼|사|오|육|칠|팔|구)?$/.exec(word);
    if (!m) return null;
    const tens = m[1] ? SINO_DIGITS[m[1]] : 1;
    const ones = m[2] ? SINO_DIGITS[m[2]] : 0;
    return tens * 10 + ones;
  }

  // Turns everyday speech into the wording the parsers below read. Rejected values ("기흥 말고") are cut out.
  function normalizeSpeech(text, now, { date = true, time = true } = {}) {
    let out = text;
    for (const [pattern, replacement] of MISHEARD) out = out.replace(pattern, replacement);
    const sinoDate = (word) => (/^\d+$/.test(word) ? Number(word) : parseSinoMinute(word));
    out = out.replace(/(?<![가-힣\d])(일|이|삼|사|오|유|칠|팔|구|시|십일|십이)월\s*(?=\d|[일이삼사오육칠팔구십]+\s*일)/g,
      (_, word) => `${word === "유" ? 6 : word === "시" ? 10 : sinoDate(word)}월 `);
    out = out.replace(/([월달])\s*([일이삼사오육칠팔구십]{1,3})\s*일(?!요일)/g, (all, unit, word) => {
      const day = sinoDate(word);
      return day ? `${unit} ${day}일` : all;
    });
    const arrival = hasArrivalMeaning(out);
    for (const [pattern, replacement] of SPEECH_REWRITES) out = out.replace(pattern, replacement);

    const negated = [];
    out = out.replace(NEGATED_REGEX, (...args) => {
      const { value } = args[args.length - 1];
      const whole = args[args.length - 2];
      const rest = whole.slice(args[args.length - 3] + args[0].length);
      negated.push(value);
      const week = /^(?:이번|다다음|다음)\s*주/.exec(value);
      return week && /^\s*[일월화수목금토]요일/.test(rest) ? ` ${week[0]} ` : " ";
    });

    let relative = null;
    const hasTime = findMatches(out, TIME_TOKEN_REGEX).length > 0;
    const hasDate = DATE_WORD.test(out);
    const later = /(?<!시\s*)(?<![가-힣\d])(?:(한|두|세|\d{1,2})\s*시간(?:\s*(반))?)?\s*(?:(\d{1,3}|[일이삼사오육칠팔구십]{1,3})\s*분)?\s*(?:뒤|있다가?|후)(?:에|로|쯤)*(?=$|[\s.,?!~])/.exec(out);
    if (date && time && !hasTime && !hasDate) {
      let minutes = null;
      let kind = "exact";
      let phrase = null;
      if (later && (later[1] || later[3])) {
        const hours = later[1] ? ({ 한: 1, 두: 2, 세: 3 }[later[1]] ?? Number(later[1])) : 0;
        minutes = hours * 60 + (later[2] ? 30 : 0) + (later[3] ? sinoDate(later[3]) : 0);
        phrase = later[0];
      } else {
        const nowWord = /(?<![가-힣])지금(?:\s*(?:바로|당장))?(?=$|[\s.,?!~])/.exec(out);
        if (nowWord) [minutes, kind, phrase] = [0, "after", nowWord[0]];
      }
      if (phrase !== null && Number.isFinite(minutes) && minutes < 1440) {
        const at = kstParts(new Date(validNow(now).getTime() + minutes * 60000));
        relative = { date: formatDate(at.year, at.month, at.day), time: buildTime(at.hour * 60 + at.minute, kind) };
        out = out.replace(phrase, " ");
      }
    }
    out = out.replace(/(?<![가-힣])이따가?(?=$|[\s.,?!~])/g, date && !hasDate && !relative ? "오늘" : " ");
    out = out.replace(/(?<![가-힣])지금(?=$|[\s.,?!~])/g, " ");
    return { text: out.replace(/\s+/g, " ").trim(), negated, relative, arrival };
  }

  // "8시까지 회사에 가야 돼" gives the arrival time, wherever the words sit in the sentence.
  function hasArrivalMeaning(text) {
    const place = "(?:(?:삼성\\s*)?(?:전자|sdi|에스디아이|기흥|천안|온양|회사|사업장)(?:에|으로|로)?\\s*)*";
    return /도착/.test(text)
      || new RegExp(`(?:시|반|분)\\s*까지\\s*${place}(?:출근|가야|가려|들어가)`, "i").test(text)
      || /(?:회사|사업장)(?:에|로)?\s*.{0,14}(?:시|반|분)\s*까지\s*(?:가|들어가)/.test(text);
  }

  function parseDates(cleaned, kst, spans) {
    const todayIso = formatDate(kst.year, kst.month, kst.day);
    const tomorrowIso = addDays(todayIso, 1);
    const thisMonday = addDays(todayIso, -((kst.weekday + 6) % 7));
    const dateSpans = [];
    const mentions = [];

    const consumeDateSpan = (start, end, info) => {
      let actualEnd = end;
      const tail = cleaned.slice(end);
      const particle = /^\s*(?:에는|에|은|는|의)(?=$|[\s.,?!~·\-])/.exec(tail);
      if (particle) actualEnd += particle[0].length;
      addSpan(spans, start, actualEnd);
      addSpan(dateSpans, start, actualEnd);
      mentions.push({ start, end: actualEnd, ...info });
    };

    const addYmd = (start, end, year, month, day, raw) => {
      if (!isValidCalendarDate(year, month, day)) {
        consumeDateSpan(start, end, {
          kind: "invalid",
          reason: `'${raw}'은(는) 달력에 없는 날짜입니다.`,
          options: buildDateQuestionOptions([], todayIso, tomorrowIso, kst.year),
        });
        return;
      }
      const iso = formatDate(year, month, day);
      if (iso < todayIso) {
        consumeDateSpan(start, end, {
          kind: "past",
          date: iso,
          reason: `${fullDateLabel(iso, kst.year)}은(는) 이미 지난 날짜입니다.`,
          options: buildDateQuestionOptions([], todayIso, tomorrowIso, kst.year),
        });
        return;
      }
      consumeDateSpan(start, end, { kind: "resolved", date: iso });
    };

    for (const item of findMatches(cleaned, /(?<!\d)(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      addYmd(item.start, item.end, Number(item.match[1]), Number(item.match[2]), Number(item.match[3]), item.match[0]);
    }
    for (const item of findMatches(cleaned, /(?<!\d)(\d{4})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      addYmd(item.start, item.end, Number(item.match[1]), Number(item.match[2]), Number(item.match[3]), item.match[0]);
    }
    for (const item of findMatches(cleaned, /(올해|내년|작년)\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const offset = item.match[1] === "내년" ? 1 : item.match[1] === "작년" ? -1 : 0;
      addYmd(item.start, item.end, kst.year + offset, Number(item.match[2]), Number(item.match[3]), item.match[0]);
    }

    for (const item of findMatches(cleaned, /다음\s*달\s*(\d{1,2})\s*일/g)) {
      const next = kst.month === 12 ? [kst.year + 1, 1] : [kst.year, kst.month + 1];
      addYmd(item.start, item.end, next[0], next[1], Number(item.match[1]), item.match[0]);
    }
    for (const item of findMatches(cleaned, /(?:(하루|이틀|사흘|나흘|일주일)|(?<!\d)(\d{1,2})\s*일)\s*(?:뒤|후)/g)) {
      const days = item.match[1] ? DAY_COUNTS[item.match[1]] : Number(item.match[2]);
      consumeDateSpan(item.start, item.end, { kind: "resolved", date: addDays(todayIso, days) });
    }

    for (const item of findMatches(cleaned, /(?<!\d)(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const month = Number(item.match[1]);
      const day = Number(item.match[2]);
      if (!isValidCalendarDate(kst.year, month, day)) {
        const nextValid = isValidCalendarDate(kst.year + 1, month, day) ? formatDate(kst.year + 1, month, day) : null;
        consumeDateSpan(item.start, item.end, {
          kind: "invalid",
          reason: `'${item.match[0]}'은(는) 올해 달력에 없는 날짜입니다.`,
          options: buildDateQuestionOptions(nextValid ? [nextValid] : [], todayIso, tomorrowIso, kst.year),
        });
        continue;
      }
      const iso = formatDate(kst.year, month, day);
      if (iso < todayIso) {
        const nextYearIso = isValidCalendarDate(kst.year + 1, month, day) ? formatDate(kst.year + 1, month, day) : null;
        consumeDateSpan(item.start, item.end, {
          kind: "past",
          date: iso,
          reason: `${dateLabel(iso)}은(는) 올해 이미 지난 날짜입니다. 어느 날을 찾으시나요?`,
          options: buildDateQuestionOptions(nextYearIso ? [nextYearIso] : [], todayIso, tomorrowIso, kst.year),
        });
        continue;
      }
      consumeDateSpan(item.start, item.end, { kind: "resolved", date: iso });
    }

    for (const item of findMatches(cleaned, /(이번\s*주|금주|다음\s*주|차주|다다음\s*주|지난\s*주|저번\s*주)\s*([일월화수목금토])요일/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const prefix = item.match[1].replace(/\s+/g, "");
      const weekOffset = prefix === "다음주" || prefix === "차주" ? 7
        : prefix === "다다음주" ? 14
        : prefix === "지난주" || prefix === "저번주" ? -7
        : 0;
      const wIdx = WEEKDAYS.indexOf(item.match[2]);
      const monIdx = (wIdx + 6) % 7;
      const iso = addDays(thisMonday, weekOffset + monIdx);
      if (iso < todayIso) {
        const diff = (wIdx - kst.weekday + 7) % 7;
        const upcoming = addDays(todayIso, diff === 0 ? 7 : diff);
        consumeDateSpan(item.start, item.end, {
          kind: "past",
          date: iso,
          reason: `${item.match[0]}(${dateLabel(iso)})은(는) 이미 지난 날짜입니다.`,
          options: buildDateQuestionOptions([upcoming], todayIso, tomorrowIso, kst.year),
        });
      } else {
        consumeDateSpan(item.start, item.end, { kind: "resolved", date: iso });
      }
    }

    for (const item of findMatches(cleaned, /(내일\s*모레|그글피|글피|모레|내일|명일|오늘|금일|당일|어제|그저께|엊그제|그제)/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const word = item.match[1].replace(/\s+/g, "");
      if (word === "어제" || word === "그제" || word === "그저께" || word === "엊그제") {
        consumeDateSpan(item.start, item.end, {
          kind: "past",
          reason: `'${item.match[0]}'은(는) 이미 지난 날짜입니다. 탑승하실 날짜를 선택해 주세요.`,
          options: buildDateQuestionOptions([], todayIso, tomorrowIso, kst.year),
        });
        continue;
      }
      const delta = word === "내일모레" || word === "모레" ? 2
        : word === "글피" ? 3
        : word === "그글피" ? 4
        : word === "내일" || word === "명일" ? 1
        : 0;
      consumeDateSpan(item.start, item.end, { kind: "resolved", date: addDays(todayIso, delta) });
    }

    for (const item of findMatches(cleaned, /([일월화수목금토])요일/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const targetW = WEEKDAYS.indexOf(item.match[1]);
      const diff = (targetW - kst.weekday + 7) % 7;
      if (diff === 0) {
        const nextWeekIso = addDays(todayIso, 7);
        consumeDateSpan(item.start, item.end, {
          kind: "ambiguous",
          reason: `오늘이 ${item.match[1]}요일입니다. 오늘과 다음 주 ${item.match[1]}요일 중 어느 날인가요?`,
          options: [
            { label: `오늘 (${fullDateLabel(todayIso, kst.year)})`, patch: { date: todayIso } },
            { label: `다음 주 ${item.match[1]}요일 (${fullDateLabel(nextWeekIso, kst.year)})`, patch: { date: nextWeekIso } },
          ],
        });
      } else {
        consumeDateSpan(item.start, item.end, { kind: "resolved", date: addDays(todayIso, diff) });
      }
    }

    for (const item of findMatches(cleaned, /(?<!\d)(\d{1,2})\s*일(?![차간시])/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const day = Number(item.match[1]);
      if (!isValidCalendarDate(kst.year, kst.month, day)) {
        const nextValid = nextMonthSameDay(kst.year, kst.month, day);
        consumeDateSpan(item.start, item.end, {
          kind: "invalid",
          reason: `이번 달에 '${item.match[0]}'이(가) 없습니다. 날짜를 선택해 주세요.`,
          options: buildDateQuestionOptions(nextValid ? [nextValid] : [], todayIso, tomorrowIso, kst.year),
        });
        continue;
      }
      const iso = formatDate(kst.year, kst.month, day);
      if (iso < todayIso) {
        const nextIso = nextMonthSameDay(kst.year, kst.month, day);
        consumeDateSpan(item.start, item.end, {
          kind: "past",
          date: iso,
          reason: `이번 달 ${day}일(${dateLabel(iso)})은(는) 이미 지났습니다. 어느 날을 찾으시나요?`,
          options: buildDateQuestionOptions(nextIso ? [nextIso] : [], todayIso, tomorrowIso, kst.year),
        });
        continue;
      }
      consumeDateSpan(item.start, item.end, { kind: "resolved", date: iso });
    }

    if (!mentions.length) {
      return {
        hasMention: false,
        status: "missing",
        date: null,
        question: {
          field: "date",
          message: "어느 날짜 시간표를 찾으시나요?",
          options: buildDateQuestionOptions([], todayIso, tomorrowIso, kst.year),
        },
        dateSpans,
      };
    }

    const problems = mentions.filter((m) => m.kind !== "resolved");
    if (problems.length) {
      const first = problems[0];
      return {
        hasMention: true,
        status: first.kind,
        date: null,
        question: { field: "date", message: first.reason, options: first.options },
        dateSpans,
      };
    }

    const uniqueDates = [...new Set(mentions.map((m) => m.date))];
    if (uniqueDates.length > 1) {
      return {
        hasMention: true,
        status: "conflict",
        date: null,
        question: {
          field: "date",
          message: "날짜가 여러 개로 보입니다. 어느 날짜를 찾으시나요?",
          options: uniqueDates.map((iso) => ({ label: fullDateLabel(iso, kst.year), patch: { date: iso } })),
        },
        dateSpans,
      };
    }

    return {
      hasMention: true,
      status: "ok",
      date: uniqueDates[0],
      question: null,
      dateSpans,
    };
  }

  function extractTimeTokens(cleaned, spans) {
    const tokens = [];
    for (const item of findMatches(cleaned, TIME_TOKEN_REGEX)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const m = item.match;
      const hasApproxPrefix = Boolean(m[1] || m[3]);
      const meridiem = m[2] || null;
      const special = m[4] || null;
      const specialHalf = Boolean(m[5]);
      const colonHourStr = m[6];
      const colonMinStr = m[7];
      const numHourStr = m[8];
      const koHourStr = m[9];
      const hasHalf = Boolean(m[10]);
      const numMinStr = m[12];
      const sinoMinStr = m[13];

      let matchStart = item.start;
      if (!hasApproxPrefix && !meridiem && !special && koHourStr && !isStartBoundary(cleaned, spans, matchStart)) {
        continue;
      }
      if ((meridiem || m[1]) && !isStartBoundary(cleaned, spans, matchStart)) {
        if (m[1]) continue;
        if (!isStartBoundary(cleaned, spans, matchStart)) continue;
      }

      let hour;
      let minute = 0;
      let leadingZeroColon = false;
      if (special) {
        hour = special === "정오" ? 12 : 0;
        minute = specialHalf ? 30 : 0;
      } else if (colonHourStr !== undefined) {
        hour = Number(colonHourStr);
        minute = Number(colonMinStr);
        leadingZeroColon = colonHourStr.length === 2 && colonHourStr.startsWith("0");
      } else {
        hour = numHourStr !== undefined ? Number(numHourStr) : parseKoreanHour(koHourStr);
        if (hasHalf) minute = 30;
        else if (numMinStr !== undefined) minute = Number(numMinStr);
        else if (sinoMinStr !== undefined) minute = parseSinoMinute(sinoMinStr);
      }

      if (hour === null || minute === null) continue;
      tokens.push({
        start: matchStart,
        end: item.end,
        raw: item.match[0],
        hasApproxPrefix,
        meridiem,
        special,
        leadingZeroColon,
        hour,
        minute,
        spokenMinute: numMinStr !== undefined || sinoMinStr !== undefined,
      });
    }
    return tokens;
  }

  function interpretTimeToken(tok) {
    const { hour, minute, meridiem, special, leadingZeroColon } = tok;
    if (!Number.isInteger(hour) || !Number.isInteger(minute) || minute < 0 || minute > 59 || hour < 0 || hour > 24) {
      return { status: "invalid", reason: `'${tok.raw}' 시각을 다시 확인해 주세요.` };
    }
    if (hour === 24) {
      if (minute > 0 || (meridiem && ["오전", "아침", "새벽", "낮"].includes(meridiem))) {
        return { status: "invalid", reason: `'${tok.raw}'은(는) 올바른 시각이 아닙니다.` };
      }
      return { status: "midnight", hour: 0, minute: 0, explicit24: true };
    }
    if (special === "정오") {
      return { status: "ok", hour: 12, minute, meridiemGroup: "pm" };
    }
    if (special === "자정") {
      return { status: "midnight", hour: 0, minute, explicit24: true };
    }
    if (meridiem === "오전" || meridiem === "아침" || meridiem === "새벽") {
      if (hour >= 13) return { status: "invalid", reason: `'${tok.raw}'은(는) 올바른 시각이 아닙니다.` };
      const resolvedHour = hour === 12 ? 0 : hour;
      return { status: "ok", hour: resolvedHour, minute, meridiemGroup: "am" };
    }
    if (meridiem === "오후" || meridiem === "저녁") {
      if (hour === 0) return { status: "invalid", reason: `'${tok.raw}'은(는) 올바른 시각이 아닙니다.` };
      const resolvedHour = hour <= 11 ? hour + 12 : hour;
      return { status: "ok", hour: resolvedHour, minute, meridiemGroup: "pm" };
    }
    if (meridiem === "낮") {
      if (hour === 11 || hour === 12) return { status: "ok", hour, minute, meridiemGroup: hour === 11 ? "am" : "pm" };
      if (hour >= 1 && hour <= 10) return { status: "ok", hour: hour + 12, minute, meridiemGroup: "pm" };
      if (hour >= 13 && hour <= 17) return { status: "ok", hour, minute, meridiemGroup: "pm" };
      return { status: "invalid", reason: `'${tok.raw}'은(는) 올바른 시각이 아닙니다.` };
    }
    if (meridiem === "밤") {
      if (hour === 12 || hour === 0) return { status: "midnight", hour: 0, minute, explicit24: false };
      if (hour >= 1 && hour <= 3) return { status: "midnight", hour, minute, explicit24: false };
      if (hour >= 6 && hour <= 11) return { status: "ok", hour: hour + 12, minute, meridiemGroup: "pm", isNight: true };
      if (hour >= 18 && hour <= 23) return { status: "ok", hour, minute, meridiemGroup: "pm", isNight: true };
      if (hour >= 4 && hour <= 5) return { status: "ambiguous", rawHour: hour, minute };
      return { status: "invalid", reason: `'${tok.raw}'은(는) 올바른 시각이 아닙니다.` };
    }
    if (hour === 0 || (hour >= 13 && hour <= 23)) {
      return { status: "ok", hour, minute, explicit24: true, meridiemGroup: hour < 12 ? "am" : "pm" };
    }
    if (leadingZeroColon) {
      return { status: "ok", hour, minute, explicit24: true, meridiemGroup: hour < 12 ? "am" : "pm" };
    }
    return { status: "ambiguous", rawHour: hour, minute };
  }

  function checkArrivalAt(cleaned, index) {
    const tail = cleaned.slice(index);
    const direct = /^\s*(?:까지|에|쯤|경|정도|무렵|전후|이전|전에|전|으로)?\s*(?:(?:회사|사업장|캠퍼스)(?:에|으로)?\s*)?도착(?:하(?:는|려|고|야|면|할|려면)|해야|할|하고|하는)?/.exec(tail);
    if (direct) return { isArrival: true, consumedLength: direct[0].length };
    const withPlace = /^\s*(?:까지|에|쯤|경|정도|무렵|전후|이전|전에|전|으로)\s+(?:천안|기흥|온양)(?:에|으로)?\s*도착/.exec(tail);
    if (withPlace) return { isArrival: true, consumedLength: 0 };
    return { isArrival: false, consumedLength: 0 };
  }

  function parseSingleTimeModifier(cleaned, endIndex, hasApproxPrefix) {
    const tail = cleaned.slice(endIndex);
    const boundary = "(?=$|[\\s.,?!~·\\-]|에|에는|에서|으로|로|의|도|만|출근|퇴근)";
    const modPatterns = [
      ["approx", new RegExp(`^\\s*(?:전후)${boundary}`)],
      ["approx", new RegExp(`^\\s*(?:쯤|경|정도|무렵|가량|즈음)(?:에|으로)?${boundary}`)],
      ["approx", /^\s*쯤에?/],
      ["after", new RegExp(`^\\s*(?:이후(?:로|에)?|넘어서|넘어|지나서|부터|후(?:에|로)?)${boundary}`)],
      ["before", new RegExp(`^\\s*(?:이전(?:에|으로)?|전에|전|까지)${boundary}`)],
    ];
    for (const [kind, regex] of modPatterns) {
      const m = regex.exec(tail);
      if (m) return { kind, end: endIndex + m[0].length };
    }
    const particle = /^\s*(?:에는|에)(?=$|[\s.,?!~·\-])/.exec(tail);
    return {
      kind: hasApproxPrefix ? "approx" : "exact",
      end: particle ? endIndex + particle[0].length : endIndex,
    };
  }

  function formatAmPmOptions(rawHour, minute, kind) {
    const amHour = rawHour === 12 ? 0 : rawHour;
    const pmHour = rawHour === 12 ? 12 : rawHour + 12;
    const amTime = buildTime(amHour * 60 + minute, kind);
    const pmTime = buildTime(pmHour * 60 + minute, kind);
    return [
      { label: `오전 ${rawHour}시${minute ? ` ${minute}분` : ""} (${amTime.target})`, patch: { time: amTime } },
      { label: `오후 ${rawHour}시${minute ? ` ${minute}분` : ""} (${pmTime.target})`, patch: { time: pmTime } },
    ];
  }

  function parseTimes(cleaned, kst, dateResult, spans, options) {
    const tokens = extractTimeTokens(cleaned, spans);
    const todayIso = formatDate(kst.year, kst.month, kst.day);
    const arrivalQuestion = {
      field: "time",
      message: "도착 시각이 아니라 탑승(출근 정류장 승차·퇴근 사업장 출발) 시각 기준만 지원합니다. 탑승 시각을 말씀해 주세요.",
      options: [],
    };

    if (!tokens.length) {
      for (const item of findMatches(cleaned, /(?<!\d)(\d{1,3})\s*분(?!\s*(?:거리|정도\s*거리))/g)) {
        if (overlaps(spans, item.start, item.end)) continue;
        if (Number(item.match[1]) >= 60) {
          addSpan(spans, item.start, item.end);
          return {
            hasMention: true,
            time: null,
            midnightSplit: null,
            question: { field: "time", message: `'${item.match[0]}'은(는) 올바른 시각이 아닙니다. 탑승 시각을 다시 말씀해 주세요.`, options: [] },
          };
        }
      }
      for (const item of findMatches(cleaned, /(?:^|\s)([육칠팔구]십[영공일이삼사오육륙칠팔구]?)\s*분/g)) {
        if (overlaps(spans, item.start, item.end)) continue;
        addSpan(spans, item.start, item.end);
        return {
          hasMention: true,
          time: null,
          midnightSplit: null,
          question: { field: "time", message: `'${item.match[1]}분'은(는) 올바른 시각이 아닙니다. 탑승 시각을 다시 말씀해 주세요.`, options: [] },
        };
      }
      return {
        hasMention: false,
        time: null,
        midnightSplit: null,
        question: {
          field: "time",
          message: `${/첫\s*차|막\s*차/.test(cleaned) ? "첫차·막차로는 찾을 수 없습니다. " : ""}몇 시쯤 타시나요? 오전·오후와 함께 말씀해 주세요.`,
          options: [],
        },
      };
    }

    if (options.arrival) {
      for (const t of tokens) addSpan(spans, t.start, parseSingleTimeModifier(cleaned, t.end, false).end);
      return { hasMention: true, time: null, midnightSplit: null, question: arrivalQuestion };
    }

    if (tokens.length > 2) {
      for (const t of tokens) addSpan(spans, t.start, t.end);
      return {
        hasMention: true,
        time: null,
        midnightSplit: null,
        question: { field: "time", message: "시각이 여러 개 언급되었습니다. 원하는 탑승 시각을 하나만 말씀해 주세요.", options: [] },
      };
    }

    if (tokens.length === 2) {
      const [t1, t2] = tokens;
      const between = cleaned.slice(t1.end, t2.start);
      const after2 = cleaned.slice(t2.end);
      const isDirectConnector = /^\s*(?:~|[-–—]|부터|에서|에서부터)\s*$/.test(between);
      const isBetweenConnector = /^\s*(?:과|와|하고|랑)\s*$/.test(between) && /^\s*사이/.test(after2);

      if (!isDirectConnector && !isBetweenConnector) {
        if (/^\s*(?:아니(?:면)?|말고|또는|혹은|이나|거나)\s*$/.test(between)) {
          addSpan(spans, t1.start, t2.end);
        } else {
          addSpan(spans, t1.start, t1.end);
          addSpan(spans, t2.start, t2.end);
        }
        const i1 = interpretTimeToken(t1);
        let i2 = interpretTimeToken(t2);
        if (i1.status === "ok" && t1.meridiem && i2.status === "ambiguous") { // "아침 7시 아니 8시"
          i2 = { status: "ok", hour: (i2.rawHour % 12) + (i1.meridiemGroup === "pm" ? 12 : 0), minute: i2.minute };
        }
        const options = [];
        if (i1.status === "ok" && i2.status === "ok") {
          const time1 = buildTime(i1.hour * 60 + i1.minute, t1.hasApproxPrefix ? "approx" : "exact");
          const time2 = buildTime(i2.hour * 60 + i2.minute, t2.hasApproxPrefix ? "approx" : "exact");
          options.push(
            { label: time1.target, patch: { time: time1 } },
            { label: time2.target, patch: { time: time2 } }
          );
        }
        return {
          hasMention: true,
          time: null,
          midnightSplit: null,
          question: {
            field: "time",
            message: "시각이 둘인데 범위가 아닙니다. 어느 시각으로 찾을까요?",
            options,
          },
        };
      }

      const rangeTail = /^\s*(?:까지|사이(?:에|로)?|동안)(?:에|으로)?/.exec(after2);
      let endIdx = t2.end + (rangeTail ? rangeTail[0].length : 0);
      const arrival = checkArrivalAt(cleaned, t2.end);
      if (arrival.isArrival) {
        addSpan(spans, t1.start, Math.max(endIdx, t2.end + arrival.consumedLength));
        return { hasMention: true, time: null, midnightSplit: null, question: arrivalQuestion };
      }
      addSpan(spans, t1.start, endIdx);

      const i1 = interpretTimeToken(t1);
      const i2 = interpretTimeToken(t2);
      if (i1.status === "invalid" || i2.status === "invalid") {
        return {
          hasMention: true,
          time: null,
          midnightSplit: null,
          question: { field: "time", message: (i1.reason || i2.reason || "시각을 다시 말씀해 주세요."), options: [] },
        };
      }

      if (i1.status === "ambiguous" && i2.status === "ambiguous") {
        const amH1 = i1.rawHour === 12 ? 0 : i1.rawHour;
        const amH2 = i2.rawHour === 12 && i1.rawHour >= 1 && i1.rawHour <= 11 ? 12 : (i2.rawHour === 12 ? 0 : i2.rawHour);
        const amM1 = amH1 * 60 + i1.minute;
        const amM2 = amH2 * 60 + i2.minute;
        if (amM2 < amM1) {
          return {
            hasMention: true,
            time: null,
            midnightSplit: null,
            question: { field: "time", message: "끝 시각이 시작 시각보다 이릅니다. 시간 범위를 다시 말씀해 주세요.", options: [] },
          };
        }
        const pmH1 = i1.rawHour === 12 ? 12 : i1.rawHour + 12;
        const pmH2 = i2.rawHour === 12 ? 12 : i2.rawHour + 12;
        const amRange = { start: formatHHMM(amM1), end: formatHHMM(amM2), target: formatHHMM(amM1), kind: "range" };
        const pmRange = { start: formatHHMM(pmH1 * 60 + i1.minute), end: formatHHMM(pmH2 * 60 + i2.minute), target: formatHHMM(pmH1 * 60 + i1.minute), kind: "range" };
        return {
          hasMention: true,
          time: null,
          midnightSplit: null,
          question: {
            field: "time",
            message: "오전과 오후 중 어느 시간대인가요?",
            options: [
              { label: `오전 ${amRange.start}~${amRange.end}`, patch: { time: amRange } },
              { label: `오후 ${pmRange.start}~${pmRange.end}`, patch: { time: pmRange } },
            ],
          },
        };
      }

      if (i1.status === "ambiguous") {
        return {
          hasMention: true,
          time: null,
          midnightSplit: null,
          question: { field: "time", message: "시작 시각의 오전·오후가 모호합니다. 다시 말씀해 주세요.", options: [] },
        };
      }

      let h1 = i1.hour;
      const m1 = i1.minute;
      let h2 = i2.hour;
      const m2 = i2.minute;
      let inheritedNight = false;

      if (i2.status === "ambiguous") {
        if (i1.meridiemGroup === "am") {
          h2 = i2.rawHour === 12 && h1 >= 1 ? 12 : (i2.rawHour === 12 ? 0 : i2.rawHour);
        } else if (t1.meridiem === "밤" && h1 >= 20 && (i2.rawHour === 12 || (i2.rawHour >= 1 && i2.rawHour <= 3))) {
          h2 = i2.rawHour === 12 ? 0 : i2.rawHour;
          inheritedNight = true;
        } else {
          h2 = i2.rawHour === 12 ? 12 : i2.rawHour + 12;
        }
      }

      const startMin = h1 * 60 + m1;
      const endMin = h2 * 60 + m2;
      if (endMin < startMin) {
        const isOvernight = startMin >= 18 * 60 && endMin < 6 * 60
          && (i2.explicit24 || i2.status === "midnight" || i2.meridiemGroup === "am" || inheritedNight);
        if (!isOvernight) {
          return {
            hasMention: true,
            time: null,
            midnightSplit: null,
            question: { field: "time", message: "끝 시각이 시작 시각보다 이릅니다. 시간 범위를 다시 말씀해 주세요.", options: [] },
          };
        }
      }

      return {
        hasMention: true,
        time: { start: formatHHMM(startMin), end: formatHHMM(endMin), target: formatHHMM(startMin), kind: "range" },
        midnightSplit: null,
        question: null,
      };
    }

    const tok = tokens[0];
    const arrival = checkArrivalAt(cleaned, tok.end);
    if (arrival.isArrival) {
      addSpan(spans, tok.start, tok.end + arrival.consumedLength);
      return { hasMention: true, time: null, midnightSplit: null, question: arrivalQuestion };
    }

    // "7시 5분 전" is usually 6:55 but can also mean before 7:05, so the user picks.
    const minutesBefore = tok.spokenMinute && /^\s*전(?!후)(?:에는|에|엔|까지|쯤)?(?=$|[\s.,?!~·\-])/.exec(cleaned.slice(tok.end));
    if (minutesBefore) {
      addSpan(spans, tok.start, tok.end + minutesBefore[0].length);
      const at = interpretTimeToken(tok);
      const total = at.hour * 60 + at.minute;
      const early = at.status === "ok" ? buildTime(at.hour * 60 - at.minute, "exact") : null;
      return {
        hasMention: true,
        time: null,
        midnightSplit: null,
        question: {
          field: "time",
          message: early ? `'${tok.raw}${minutesBefore[0]}'은(는) 어느 시각인가요?` : "탑승 시각을 오전·오후와 함께 다시 말씀해 주세요.",
          options: early ? [
            { label: early.target, patch: { time: early } },
            { label: `${formatHHMM(total)} 이전`, patch: { time: buildTime(total, "before") } },
          ] : [],
        },
      };
    }

    const mod = parseSingleTimeModifier(cleaned, tok.end, tok.hasApproxPrefix);
    addSpan(spans, tok.start, mod.end);

    const info = interpretTimeToken(tok);
    if (info.status === "invalid") {
      return {
        hasMention: true,
        time: null,
        midnightSplit: null,
        question: { field: "time", message: info.reason, options: [] },
      };
    }
    if (info.status === "ambiguous") {
      return {
        hasMention: true,
        time: null,
        midnightSplit: null,
        question: {
          field: "time",
          message: `'${tok.raw}'은(는) 오전인가요, 오후인가요?`,
          options: formatAmPmOptions(info.rawHour, info.minute, mod.kind),
        },
      };
    }
    if (info.status === "midnight") {
      const targetMin = info.hour * 60 + info.minute;
      const timeObj = buildTime(targetMin, mod.kind);
      const hhmm = formatHHMM(targetMin);
      const baseDate = (dateResult.status === "ok" && dateResult.date) || options.baseDateHint || todayIso;
      const nextDate = addDays(baseDate, 1);
      return {
        hasMention: true,
        time: null,
        midnightSplit: {
          field: "date",
          message: `자정 무렵(${hhmm})은 날짜가 하루 갈릴 수 있습니다. 어느 날짜의 ${hhmm}을 찾으시나요?`,
          options: [
            { label: `${fullDateLabel(baseDate, kst.year)} ${hhmm}`, patch: { date: baseDate, time: timeObj } },
            { label: `${fullDateLabel(nextDate, kst.year)} ${hhmm}`, patch: { date: nextDate, time: timeObj } },
          ],
        },
        question: null,
      };
    }

    return {
      hasMention: true,
      time: buildTime(info.hour * 60 + info.minute, mod.kind),
      midnightSplit: null,
      question: null,
    };
  }

  function parseDirection(cleaned, spans) {
    let hasBoth = false;
    const found = new Set();
    for (const item of findMatches(cleaned, /(출퇴근|출근|퇴근)(?:\s*(?:하는데|하려고|하려는데|하는|하고|할라고|할라|할래|할게|하게|해서|해야|합니다|해요|이거든요?|이에요|이요|인데요?|버스|셔틀|(?:할|해|이야|이고|이지|으로|차|편|길|용)(?=$|[^가-힣]|(?:에|로|은|는|요)(?![가-힣])))(?:\s*(?:건데요?|거야|거지|거든요?|그러는데|되는데|돼요?)(?=$|[\s.,?!]))?)?/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      addSpan(spans, item.start, item.end);
      if (item.match[1] === "출퇴근") hasBoth = true;
      else found.add(item.match[1]);
    }
    const directionOptions = [
      { label: "출근", patch: { direction: "출근" } },
      { label: "퇴근", patch: { direction: "퇴근" } },
    ];
    if (hasBoth || found.size > 1) {
      return {
        hasMention: true,
        direction: null,
        question: { field: "direction", message: "출근과 퇴근 중 어느 방향인가요?", options: directionOptions },
      };
    }
    if (found.size === 0) {
      return {
        hasMention: false,
        direction: null,
        question: { field: "direction", message: "출근과 퇴근 중 어느 방향인가요?", options: directionOptions },
      };
    }
    return { hasMention: true, direction: [...found][0], question: null };
  }

  function workplaceOptions(list = DEFAULT_WORKPLACES, labelFn = defaultWorkplaceLabel) {
    return list.map((wp) => ({ label: labelFn(wp), patch: { workplace: wp } }));
  }

  function parseWorkplace(cleaned, spans, protectedStopSpans) {
    const blocked = (start, end) => overlaps(spans, start, end) || overlaps(protectedStopSpans, start, end);
    const consumeWorkplace = (start, end) => {
      let actualEnd = end;
      const tail = cleaned.slice(end);
      const particle = /^\s*(?:에서는|에서도|에서만|으로는|으로도|에서|으로|에|행|방면|방향|쪽(?:에서|으로)?)(?=$|[\s.,?!~·\-])/.exec(tail);
      if (particle) actualEnd += particle[0].length;
      addSpan(spans, start, actualEnd);
    };

    const unsupported = [];
    const unsupportedRegexes = [
      /(?:삼성\s*전자|삼전)\s*(?:기흥|화성|평택|수원|구미|광주|동탄|용인|서초|우면|서울)(?:\s*(?:사업장|캠퍼스))?/gi,
      /(?:삼성\s*)?(?:sdi|에스디아이)\s*(?:울산|수원|구미|청주|화성|평택)(?:\s*(?:사업장|캠퍼스))?/gi,
      /(?:화성|평택|수원|구미|광주|탕정|아산)\s*(?:사업장|캠퍼스)/gi,
      /삼성\s*(?:디스플레이|전기|바이오(?:로직스)?)/gi,
    ];
    for (const regex of unsupportedRegexes) {
      for (const item of findMatches(cleaned, regex)) {
        if (blocked(item.start, item.end)) continue;
        consumeWorkplace(item.start, item.end);
        unsupported.push(item.match[0]);
      }
    }

    const resolved = new Set();
    const explicitRules = [
      ["삼성전자 천안", /(?:삼성\s*전자|삼전)\s*(?:\(\s*온양\s*[/·]\s*천안\s*\)|\(\s*천안\s*[/·]\s*온양\s*\)|온양\s*[/·]\s*천안|천안\s*[/·]\s*온양|천안|온양)(?:\s*(?:사업장|캠퍼스))?/gi],
      ["삼성전자 천안", /(?:천안|온양)\s*(?:삼성\s*전자|삼전)(?:\s*(?:사업장|캠퍼스))?/gi],
      ["삼성전자 천안", /온양\s*[/·]?\s*천안(?:\s*(?:사업장|캠퍼스))?/gi],
      ["삼성전자 천안", /천안\s*[/·]?\s*온양(?:\s*(?:사업장|캠퍼스))?/gi],
      ["삼성전자 천안", /온양(?:\s*(?:사업장|캠퍼스))?(?=$|[\s.,?!~·\-/]|에서|으로|에|행|방면|방향|쪽)/gi],
      ["천안", /(?:삼성\s*)?(?:sdi|에스디아이)\s*(?:\(\s*천안\s*\)|천안)(?:\s*(?:사업장|캠퍼스))?/gi],
      ["천안", /천안\s*(?:삼성\s*)?(?:sdi|에스디아이)(?:\s*(?:사업장|캠퍼스))?/gi],
      ["기흥", /(?:삼성\s*)?(?:sdi|에스디아이)\s*(?:\(\s*기흥\s*\)|기흥)(?:\s*(?:사업장|캠퍼스))?/gi],
      ["기흥", /기흥\s*(?:삼성\s*)?(?:sdi|에스디아이)(?:\s*(?:사업장|캠퍼스))?/gi],
    ];
    for (const [wp, regex] of explicitRules) {
      for (const item of findMatches(cleaned, regex)) {
        if (blocked(item.start, item.end)) continue;
        consumeWorkplace(item.start, item.end);
        resolved.add(wp);
      }
    }

    let hasSdi = false;
    let hasSec = false;
    let hasGiheung = false;
    let hasCheonan = false;

    for (const item of findMatches(cleaned, /(?:삼성\s*)?(?:sdi|에스디아이)(?:\s*(?:사업장|캠퍼스))?/gi)) {
      if (blocked(item.start, item.end)) continue;
      consumeWorkplace(item.start, item.end);
      hasSdi = true;
    }
    for (const item of findMatches(cleaned, /(?:삼성\s*전자|삼전)(?:\s*(?:사업장|캠퍼스))?/gi)) {
      if (blocked(item.start, item.end)) continue;
      consumeWorkplace(item.start, item.end);
      hasSec = true;
    }
    for (const item of findMatches(cleaned, /기흥(?:\s*(?:사업장|캠퍼스))?/g)) {
      if (blocked(item.start, item.end)) continue;
      consumeWorkplace(item.start, item.end);
      hasGiheung = true;
    }
    for (const item of findMatches(cleaned, /천안(?:\s*(?:사업장|캠퍼스))?/g)) {
      if (blocked(item.start, item.end)) continue;
      consumeWorkplace(item.start, item.end);
      hasCheonan = true;
    }

    if (hasSec && hasCheonan) {
      resolved.add("삼성전자 천안");
      hasSec = false;
      hasCheonan = false;
    }
    if (hasSdi && hasCheonan) {
      resolved.add("천안");
      hasSdi = false;
      hasCheonan = false;
    }
    if (hasSdi && hasGiheung) {
      resolved.add("기흥");
      hasSdi = false;
      hasGiheung = false;
    }
    if (hasGiheung) {
      resolved.add("기흥");
      hasGiheung = false;
    }

    if (unsupported.length) {
      return {
        hasMention: true,
        workplace: null,
        question: {
          field: "workplace",
          message: `'${unsupported[0]}'은(는) 지원하지 않는 사업장입니다. 지원하는 사업장을 선택해 주세요.`,
          options: workplaceOptions(),
        },
      };
    }

    if (resolved.size === 2 && CHEONAN_MEMBERS.every((name) => resolved.has(name))) {
      return { hasMention: true, workplace: CHEONAN, question: null };
    }

    if (resolved.size > 1) {
      return {
        hasMention: true,
        workplace: null,
        question: {
          field: "workplace",
          message: "사업장이 여러 개 언급되었습니다. 어느 사업장인가요?",
          options: workplaceOptions([...resolved]),
        },
      };
    }

    if (resolved.size === 1) {
      if (hasCheonan && !resolved.has("천안") && !resolved.has("삼성전자 천안")) {
        return {
          hasMention: true,
          workplace: null,
          question: {
            field: "workplace",
            message: "어느 사업장인가요?",
            options: workplaceOptions(),
          },
        };
      }
      return { hasMention: true, workplace: [...resolved][0], question: null };
    }

    if (hasCheonan) {
      return { hasMention: true, workplace: CHEONAN, question: null };
    }
    if (hasSdi) {
      return {
        hasMention: true,
        workplace: null,
        question: {
          field: "workplace",
          message: "삼성SDI의 어느 사업장인가요?",
          options: workplaceOptions(["천안", "기흥"]),
        },
        candidates: ["천안", "기흥"],
      };
    }
    if (hasSec) {
      return {
        hasMention: true,
        workplace: null,
        candidates: ["삼성전자 천안"],
        question: {
          field: "workplace",
          message: "어느 사업장인가요?",
          options: workplaceOptions(),
        },
      };
    }

    return {
      hasMention: false,
      workplace: null,
      question: {
        field: "workplace",
        message: "어느 사업장 통근버스인가요?",
        options: workplaceOptions(),
      },
    };
  }

  function parseExit(cleaned, spans) {
    const consumeExit = (start, end) => {
      let actualEnd = end;
      const tail = cleaned.slice(end);
      const suffix = /^\s*(?:앞에서|앞으로|앞|쪽에서|쪽으로|쪽|건너편에서|건너편|에서|으로|에)?(?=$|[\s.,?!~·\-])/.exec(tail);
      if (suffix) actualEnd += suffix[0].length;
      addSpan(spans, start, actualEnd);
    };

    for (const item of findMatches(cleaned, /(?<!\d)(\d{1,2})\s*번\s*출구/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const num = Number(item.match[1]);
      if (num >= 1 && num <= 99) {
        consumeExit(item.start, item.end);
        return num;
      }
    }

    for (const item of findMatches(cleaned, /(이십(?:[일이삼사오육칠팔구])?|십(?:[일이삼사오육칠팔구])?|[일이삼사오육칠팔구])\s*번\s*출구/g)) {
      if (overlaps(spans, item.start, item.end)) continue;
      const num = SINO_EXIT_NUMBERS.get(item.match[1]);
      if (num) {
        consumeExit(item.start, item.end);
        return num;
      }
    }

    return null;
  }

  function buildRemainder(cleaned, spans) {
    if (!spans.length) return cleaned;
    const sorted = [...spans].sort((a, b) => a.start - b.start || a.end - b.end);
    const merged = [];
    for (const s of sorted) {
      const last = merged[merged.length - 1];
      if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
      else merged.push({ start: s.start, end: s.end });
    }
    let out = "";
    let cursor = 0;
    for (const s of merged) {
      out += cleaned.slice(cursor, s.start) + " ";
      cursor = s.end;
    }
    out += cleaned.slice(cursor);
    return out.replace(/\s+/g, " ").trim();
  }

  function stripTokenEdges(token) {
    let t = token.replace(/^[.,?!~·…]+|[.,?!~·…]+$/g, "");
    return t;
  }

  function stripTrailingStopParticles(token) {
    let t = token;
    let changed = true;
    while (changed && t.length > 2) {
      changed = false;
      const multi = /^(.*?)(?:이거든요?|이에요|인데요?|이요|이야|이고|에서는|에서도|에서만|으로는|으로도|쪽에서|쪽으로|앞에서|앞으로|근처에서|에서|으로|부터|까지|가는|타는|오는|셔틀|버스)$/.exec(t);
      if (multi && multi[1].length >= 2) {
        t = multi[1];
        changed = true;
        continue;
      }
      const last = t[t.length - 1];
      if (STOP_PARTICLE_CHARS.includes(last) && t.length - 1 >= 2 && !t.endsWith("마을")) {
        t = t.slice(0, -1);
        changed = true;
        continue;
      }
      if (last === "로" && t.length - 1 >= 2) {
        const stem = t.slice(0, -1);
        if (STOP_RO_BASES.some((base) => stem.endsWith(base))) {
          t = stem;
          changed = true;
        }
      }
    }
    return t;
  }

  function applyStopAliases(stop) {
    if (!stop) return stop;
    for (const [alias, target] of STOP_ALIASES) {
      if (stop === alias) return target;
      if (stop === alias + "역") return target.endsWith("역") ? target : target + "역";
      if (stop.startsWith(alias + " ")) return target + stop.slice(alias.length);
    }
    return stop;
  }

  function extractStop(cleaned, spans) {
    const remainder = buildRemainder(cleaned, spans).replace(/첫\s*차|막\s*차|도착(?:[하해]\S*)?(?=$|\s)/g, " ").replace(/\s+/g, " ").trim()
      // Recognizers may split the name: "망포 역에서".
      .replace(/(?<![가-힣])([가-힣]{2,})\s+역(?=$|\s|에서|으로|에|이요|요)/g, (all, name) => (FILLER_TOKENS.has(name) ? all : `${name}역`));
    if (!remainder) return null;

    const rawTokens = remainder.split(" ").map(stripTokenEdges).filter(Boolean);
    const kept = [];
    for (const rawTok of rawTokens) {
      if (FILLER_TOKENS.has(rawTok)) continue;
      const stripped = stripTrailingStopParticles(rawTok);
      if (!stripped || FILLER_TOKENS.has(stripped)) continue;
      kept.push(stripped);
    }

    const joined = applyStopAliases(kept.join(" ").replace(/\s+/g, " ").trim());
    if (!joined || /^[.,?!~…\s]+$/.test(joined)) return null;
    return joined;
  }

  function analyzeText(cleaned, now, options = {}) {
    const kst = kstParts(now);
    const spans = [];

    let holidayQuestion = null;
    for (const item of findMatches(cleaned, HOLIDAY_REGEX)) {
      addSpan(spans, item.start, item.end);
      holidayQuestion = {
        field: "text",
        message: "공휴일·휴일·패밀리데이·명절 운행 여부는 달력으로 판단할 수 없습니다. 수동 검색(직접 검색)에서 운행일을 직접 선택해 확인해 주세요.",
        options: [],
      };
    }

    const protectedStopSpans = [];
    for (const item of findMatches(cleaned, PROTECTED_STOP_REGEX)) {
      addSpan(protectedStopSpans, item.start, item.end);
    }

    let dateResult = parseDates(cleaned, kst, spans);
    let timeResult = parseTimes(cleaned, kst, dateResult, spans, options);
    if (options.relative) {
      dateResult = { hasMention: true, status: "ok", date: options.relative.date, question: null, dateSpans: [] };
      timeResult = { hasMention: true, time: options.relative.time, midnightSplit: null, question: null };
    }
    const directionResult = parseDirection(cleaned, spans);
    const workplaceResult = parseWorkplace(cleaned, spans, protectedStopSpans);
    const exit = parseExit(cleaned, spans);
    const stop = extractStop(cleaned, spans);

    let finalDate = dateResult.date;
    let finalTime = timeResult.time;
    const questions = [];

    if (holidayQuestion) questions.push(holidayQuestion);

    if (timeResult.midnightSplit && (dateResult.status === "ok" || dateResult.status === "missing")) {
      finalDate = null;
      finalTime = null;
      questions.push(cloneQuestion(timeResult.midnightSplit));
    } else {
      if (dateResult.question) {
        if (!(holidayQuestion && dateResult.status === "missing")) {
          questions.push(dateResult.question);
        }
      }
      if (timeResult.question) questions.push(timeResult.question);
    }

    if (directionResult.question) questions.push(directionResult.question);
    if (workplaceResult.question) questions.push(workplaceResult.question);
    if (!stop) {
      questions.push({
        field: "stop",
        message: "어느 정류장에서 타시거나 내리시나요?",
        options: [],
      });
    }

    return {
      text: cleaned,
      date: finalDate,
      time: finalTime,
      direction: directionResult.direction,
      workplace: workplaceResult.workplace,
      stop,
      exit,
      questions,
      meta: {
        holidayQuestion,
        dateResult,
        timeResult,
        directionResult,
        workplaceResult,
        hasExit: exit !== null,
      },
    };
  }

  // "천안인데 전자 말고" leaves the other company.
  function withoutCompany(workplace, negated, now) {
    if (workplace !== CHEONAN) return workplace;
    const out = new Set(negated.flatMap((value) => {
      const { workplace: named, candidates } = analyzeText(value, now, {}).meta.workplaceResult;
      return named ? membersOf(named) : candidates || [];
    }));
    const left = CHEONAN_MEMBERS.filter((name) => !out.has(name));
    return left.length === 1 ? left[0] : workplace;
  }

  function parse(text, { now = new Date() } = {}) {
    const norm = normalizeInput(text);
    if (!norm.ok) {
      if (norm.reason === "type") return textErrorQuery("문자열로 입력해 주세요.");
      if (norm.reason === "too_long") return textErrorQuery("입력은 200자 이하로 작성해 주세요.");
      return textErrorQuery("찾을 셔틀 내용을 입력해 주세요.");
    }
    const speech = normalizeSpeech(norm.text, now);
    const analyzed = analyzeText(speech.text, now, speech);
    return {
      text: norm.text,
      date: analyzed.date,
      time: analyzed.time,
      direction: analyzed.direction,
      workplace: withoutCompany(analyzed.workplace, speech.negated, now),
      stop: analyzed.stop,
      exit: analyzed.exit,
      questions: analyzed.questions,
    };
  }

  function answer(query, field, patch) {
    const base = cloneQuery(query || textErrorQuery(""));
    const safePatch = clonePatch(patch);
    const merged = { ...base, ...safePatch };
    merged.questions = base.questions.map(cloneQuestion);

    const resolvedFields = new Set();
    if (typeof field === "string" && field) resolvedFields.add(field);
    for (const key of ["date", "time", "direction", "workplace", "stop", "text"]) {
      if (safePatch[key] !== undefined && safePatch[key] !== null) resolvedFields.add(key);
    }
    if (Array.isArray(safePatch.stationNames) && safePatch.stationNames.length > 0) {
      resolvedFields.add("stop");
    }
    if (safePatch.allowPast === true) {
      resolvedFields.add("date");
    }

    if (safePatch.date !== undefined && safePatch.allowPast === undefined) {
      delete merged.allowPast;
    }
    if (safePatch.stop !== undefined && safePatch.stationNames === undefined) {
      delete merged.stationNames;
    }
    if (safePatch.workplace !== undefined) {
      delete merged.savedWorkplace;
    }

    merged.questions = merged.questions.filter((q) => !resolvedFields.has(q.field));
    return merged;
  }

  function upsertQuestion(questions, newQuestion) {
    const idx = questions.findIndex((q) => q.field === newQuestion.field);
    const cloned = cloneQuestion(newQuestion);
    if (idx >= 0) questions[idx] = cloned;
    else questions.push(cloned);
  }

  function removeQuestion(questions, field) {
    return questions.filter((q) => q.field !== field);
  }

  function isAmPmTimeQuestion(q) {
    if (!q || q.field !== "time" || !Array.isArray(q.options) || q.options.length < 2) return false;
    return q.options.some((o) => /^오전/.test(o.label)) && q.options.some((o) => /^오후/.test(o.label));
  }

  function refine(query, text, { now = new Date() } = {}) {
    if (!query || typeof query !== "object") return parse(text, { now });
    const norm = normalizeInput(text);
    if (!norm.ok) return cloneQuery(query);

    const onlyTextError = query.questions?.length === 1 && query.questions[0].field === "text"
      && !query.date && !query.time && !query.direction && !query.workplace && !query.stop;
    if (onlyTextError) return parse(norm.text, { now });

    let next = cloneQuery(query);
    const asked = (field) => next.questions.find((q) => q.field === field);
    const speech = normalizeSpeech(norm.text, now, { date: Boolean(asked("date")), time: true });
    if (speech.relative && next.date && next.date !== speech.relative.date) speech.relative = null;
    let workingText = speech.text;
    let changed = false;

    // A rejected value must not stay chosen.
    for (const value of speech.negated) {
      const rejected = analyzeText(value, now, {});
      const blank = analyzeText("", now, {}).questions;
      const clear = (field) => {
        next[field] = null;
        if (!asked(field)) upsertQuestion(next.questions, blank.find((q) => q.field === field));
        changed = true;
      };
      if (rejected.date && rejected.date === next.date) { clear("date"); delete next.allowPast; }
      if (rejected.time && next.time && rejected.time.target === next.time.target) clear("time");
      if (rejected.direction && rejected.direction === next.direction) clear("direction");
      if (rejected.workplace && (rejected.workplace === next.workplace || membersOf(rejected.workplace).includes(next.workplace))) {
        clear("workplace");
        delete next.savedWorkplace;
      }
      const left = withoutCompany(next.workplace, [value], now);
      if (left !== next.workplace) { next.workplace = left; delete next.savedWorkplace; changed = true; }
      if (rejected.exit && rejected.exit === next.exit) { next.exit = null; delete next.stationNames; changed = true; }
      if (rejected.stop && normalizeKey(rejected.stop) === normalizeKey(next.stop)) { clear("stop"); next.exit = null; delete next.stationNames; }
    }

    // Replies that point at the choices on screen.
    if (next.questions.length === 1 && next.questions[0].options.length) {
      const { field, options } = next.questions[0];
      const ordinal = /^(?:(첫|두|세|네|다섯)\s*번째|(\d)\s*번째)(?:\s*(?:거|것|걸로))?(?:요|로|이요|로요)?$/.exec(workingText);
      const index = ordinal ? ordinal[2] ? Number(ordinal[2]) - 1 : ["첫", "두", "세", "네", "다섯"].indexOf(ordinal[1]) : -1;
      const yes = options.length === 1 && /^(?:응|네|예|어|맞아요?|그래요?|그거)$/.test(workingText);
      const picked = yes ? options[0] : options[index];
      if (picked) {
        next = answer(next, field, picked.patch);
        workingText = "";
        changed = true;
      }
    }
    workingText = workingText.replace(/(?:첫|두|세|네|다섯|\d)\s*번째(?:\s*(?:거|것|걸로))?/g, " ").replace(/\s+/g, " ").trim();

    // "5번" alone is an exit of the stop already named, never a stop name.
    if (asked("stop")) {
      workingText = workingText.replace(/(?<![가-힣\d])(\d{1,2}|이?십?[일이삼사오육칠팔구]|이?십)\s*번(?!\s*출구)(?:이요|이에요|이야|으로|요)?(?=$|[\s.,?!~])/g, "$1번 출구");
    }

    const holidayMatches = findMatches(workingText, HOLIDAY_REGEX);
    if (holidayMatches.length) {
      const hq = {
        field: "text",
        message: "공휴일·휴일·패밀리데이·명절 운행 여부는 달력으로 판단할 수 없습니다. 수동 검색(직접 검색)에서 운행일을 직접 선택해 확인해 주세요.",
        options: [],
      };
      next.questions = [hq, ...removeQuestion(next.questions, "text")];
      next.text = [query.text, norm.text].filter(Boolean).join(" ").trim();
      return next;
    }

    const timeQ = next.questions.find((q) => q.field === "time");
    if (isAmPmTimeQuestion(timeQ)) {
      const quickTokens = extractTimeTokens(workingText, []);
      if (!quickTokens.length) {
        const meridiemMatch = /(?:^|\s)(오전|아침|새벽|오후|저녁|낮|밤)(?:에|으로|쪽)?(?:이에요|예요|이요|요|입니다|이지요?|이죠|이야|이고|이거든요?|인데요?)?(?=$|[\s.,?!~·\-])/i.exec(workingText);
        const bothHalves = /오전|아침|새벽/.test(workingText) && /오후|저녁|낮|밤/.test(workingText);
        if (meridiemMatch && !bothHalves) {
          const word = meridiemMatch[1];
          const isAm = ["오전", "아침", "새벽"].includes(word);
          const picked = timeQ.options.find((opt) => (isAm ? /^오전/.test(opt.label) : /^오후/.test(opt.label)));
          if (picked) {
            next = answer(next, "time", picked.patch);
            workingText = (workingText.slice(0, meridiemMatch.index) + " " + workingText.slice(meridiemMatch.index + meridiemMatch[0].length))
              .replace(/\s+/g, " ")
              .trim();
            changed = true;
          }
        }
      }
    }

    const dateQ = next.questions.find((q) => q.field === "date");
    if (dateQ && Array.isArray(dateQ.options)) {
      const allowPastOpt = dateQ.options.find((o) => o.patch?.allowPast === true);
      if (allowPastOpt && /(?:그래도|오늘\s*시간표)/.test(workingText)) {
        next = answer(next, "date", allowPastOpt.patch);
        workingText = workingText.replace(/(?:그래도|오늘\s*시간표(?:\s*보기)?)/g, " ").replace(/\s+/g, " ").trim();
        changed = true;
      } else {
        const nextWeekOpt = dateQ.options.find((o) => o.label.includes("다음 주"));
        if (nextWeekOpt && /다음\s*주/.test(workingText) && !/요일/.test(workingText)) {
          next = answer(next, "date", nextWeekOpt.patch);
          workingText = workingText.replace(/다음\s*주(?:요)?/g, " ").replace(/\s+/g, " ").trim();
          changed = true;
        }
      }
    }

    const stopQ = next.questions.find((q) => q.field === "stop");
    if (stopQ && Array.isArray(stopQ.options) && stopQ.options.length) {
      const showAllOpt = stopQ.options.find((o) => o.label === "모두 보기");
      if (showAllOpt && /^(?:모두(?:\s*보기)?|전체(?:\s*보기)?|다\s*보여줘|아무\s*(?:거나|데나)|상관\s*없어)(?:요)?[.,?!]?$/.test(workingText)) {
        next = answer(next, "stop", showAllOpt.patch);
        workingText = "";
        changed = true;
      } else {
        const replies = [normalizeKey(norm.text), normalizeKey(workingText)];
        const exactOpt = stopQ.options.find((o) => replies.includes(normalizeKey(o.label)));
        if (exactOpt) {
          next = answer(next, "stop", exactOpt.patch);
          workingText = "";
          changed = true;
        }
      }
    }

    if (workingText || speech.relative) {
      const analyzed = analyzeText(workingText, now, { baseDateHint: next.date, relative: speech.relative, arrival: speech.arrival });
      const { meta } = analyzed;

      if (meta.timeResult.midnightSplit && (meta.dateResult.status === "ok" || meta.dateResult.status === "missing")) {
        next.date = null;
        next.time = null;
        delete next.allowPast;
        upsertQuestion(next.questions, meta.timeResult.midnightSplit);
        next.questions = removeQuestion(next.questions, "time");
        changed = true;
      } else {
        if (meta.dateResult.hasMention) {
          changed = true;
          const midnightOpts = dateQ && Array.isArray(dateQ.options)
            && dateQ.options.length > 0
            && dateQ.options.every((o) => o.patch?.date && o.patch?.time);
          const matchedMidnight = midnightOpts && meta.dateResult.status === "ok" && !meta.timeResult.hasMention
            ? dateQ.options.find((o) => o.patch.date === meta.dateResult.date)
            : null;
          if (matchedMidnight) {
            next = answer(next, "date", matchedMidnight.patch);
          } else if (meta.dateResult.status === "ok") {
            next.date = meta.dateResult.date;
            delete next.allowPast;
            next.questions = removeQuestion(next.questions, "date");
          } else {
            next.date = null;
            delete next.allowPast;
            upsertQuestion(next.questions, meta.dateResult.question);
          }
        }
        if (meta.timeResult.hasMention) {
          changed = true;
          if (meta.timeResult.time) {
            next.time = meta.timeResult.time;
            next.questions = removeQuestion(next.questions, "time");
          } else {
            next.time = null;
            upsertQuestion(next.questions, meta.timeResult.question);
          }
        }
      }

      if (meta.directionResult.hasMention) {
        changed = true;
        if (meta.directionResult.direction) {
          next.direction = meta.directionResult.direction;
          next.questions = removeQuestion(next.questions, "direction");
        } else {
          next.direction = null;
          upsertQuestion(next.questions, meta.directionResult.question);
        }
      }

      if (meta.workplaceResult.hasMention) {
        changed = true;
        const shown = (asked("workplace")?.options || []).flatMap((o) => membersOf(o.patch.workplace));
        if (meta.workplaceResult.workplace) {
          next.workplace = meta.workplaceResult.workplace;
          // "SDI" and then "천안" means the one Cheonan company on screen.
          const named = CHEONAN_MEMBERS.filter((name) => shown.includes(name));
          if (next.workplace === CHEONAN && named.length === 1) next.workplace = named[0];
          next.workplace = withoutCompany(next.workplace, speech.negated, now);
          delete next.savedWorkplace;
          next.questions = removeQuestion(next.questions, "workplace");
        } else {
          // "천안" and then "전자요" narrows the choice already made or on screen.
          const known = next.workplace ? membersOf(next.workplace) : shown;
          const named = known.filter((name) => meta.workplaceResult.candidates?.includes(name));
          if (named.length === 1) {
            next = answer(next, "workplace", { workplace: named[0] });
          } else {
            next.workplace = null;
            delete next.savedWorkplace;
            upsertQuestion(next.questions, meta.workplaceResult.question);
          }
        }
      }

      if (meta.hasExit) {
        changed = true;
        next.exit = analyzed.exit;
        delete next.stationNames;
        if (next.stop) next.questions = removeQuestion(next.questions, "stop");
      }

      if (analyzed.stop && !NON_STOP_RESPONSES.has(normalizeKey(analyzed.stop))) {
        const stopMissing = !next.stop || next.questions.some((q) => q.field === "stop");
        const looksLikeStop = meta.hasExit || STOP_SUFFIX_REGEX.test(analyzed.stop)
          || STOP_ALIASES.some(([alias, target]) => analyzed.stop === alias || analyzed.stop === target);
        if (stopMissing || looksLikeStop) {
          changed = true;
          next.stop = analyzed.stop;
          delete next.stationNames;
          if (!meta.hasExit && next.stop !== query.stop) next.exit = null;
          next.questions = removeQuestion(next.questions, "stop");
        }
      }
    }

    if (!changed) return cloneQuery(query);
    next.text = [query.text, norm.text].filter(Boolean).join(" ").trim();
    return next;
  }

  // With results on screen, a bare company name ("전자요") narrows them. Anything else is a new search.
  function followUp(query, text, { now = new Date() } = {}) {
    const fresh = parse(text, { now });
    if (query && !query.questions.length && !fresh.date && !fresh.time && !fresh.direction && !fresh.stop && !fresh.exit) {
      const narrowed = refine(query, text, { now });
      if (!narrowed.questions.length && narrowed.workplace !== query.workplace) return narrowed;
    }
    return fresh;
  }

  function extractExitNumbers(stationName) {
    const numbers = new Set();
    const matches = findMatches(String(stationName || ""), /(?<!\d)(\d{1,2}(?:\s*(?:번\s*)?[,·/&~]\s*\d{1,2})*)\s*번\s*출구/g);
    for (const item of matches) {
      for (const part of item.match[1].split(/[,·/&~]/)) {
        const num = Number(part.replace(/번|\s+/g, ""));
        if (Number.isInteger(num) && num >= 1 && num <= 99) numbers.add(num);
      }
    }
    return numbers;
  }

  // Spelling variants such as spacing or a trailing period are one choice for the user.
  function groupStationNames(stations, stopKey) {
    const groups = new Map();
    for (const { name } of stations) {
      const key = stopKey(name);
      if (!groups.has(key)) groups.set(key, new Set());
      groups.get(key).add(name);
    }
    return [...groups.values()].map((names) => [...names]);
  }

  // Letters (자모) that recognizers confuse count as half a mistake.
  const SOUND_ALIKE = ["ᄀᄁᄏ", "ᄃᄄᄐ", "ᄇᄈᄑ", "ᄉᄊ", "ᄌᄍᄎ", "ᄂᄅᄋ", "ᄋᄒ", "ᅢᅦᅤᅨ", "ᅬᅫᅰ", "ᅡᅣ", "ᅥᅧ", "ᅩᅭ", "ᅮᅲ", "ᅥᅩ", "ᅳᅮ", "ᆫᆼᆷ", "ᆨᆩᆿ"];
  const soundCost = (a, b) => a === b ? 0 : SOUND_ALIKE.some((group) => group.includes(a) && group.includes(b)) ? 0.5 : 1;

  // How far the spoken word is from the closest part of a stop name, so 망보역 is near 망포역(천안).
  function soundDistance(spoken, name) {
    const x = [...spoken.normalize("NFD")];
    const y = [];
    const starts = new Set();
    for (const syllable of name) {
      starts.add(y.length);
      y.push(...syllable.normalize("NFD"));
    }
    let row = Array.from({ length: y.length + 1 }, (_, j) => (starts.has(j) ? 0 : Infinity));
    x.forEach((ch, i) => {
      const next = [i + 1];
      y.forEach((other, j) => {
        next.push(Math.min(row[j + 1] + 1, next[j] + 1, row[j] + soundCost(ch, other)));
      });
      row = next;
    });
    return Math.min(...row);
  }

  function similarStations(stations, stop, exit, stopKey) {
    const plain = (value) => normalizeKey(value).replace(/[^0-9a-z가-힣]/g, "");
    const near = (spoken) => {
      const wanted = plain(spoken);
      if (wanted.length < 2) return [];
      const limit = wanted.length === 2 ? 0.5 : Math.min(3, wanted.normalize("NFD").length / 4);
      const scored = stations.map((station) => ({ station, name: plain(station.name) }))
        .map((item) => ({ ...item, distance: soundDistance(wanted, item.name) }))
        .filter(({ distance }) => distance <= limit)
        .sort((a, b) => a.distance - b.distance || a.name.length - b.name.length);
      return scored.filter(({ distance }) => distance <= scored[0].distance + 1).map(({ station }) => station);
    };
    let found = near(stop);
    // One stray word must not hide the name next to it.
    if (!found.length) found = String(stop).split(" ").filter((word) => word.length > 2 && word !== stop).flatMap(near);
    const sameExit = exit ? found.filter(({ name }) => extractExitNumbers(name).has(exit)) : [];
    return groupStationNames(sameExit.length ? sameExit : found, stopKey).slice(0, 8);
  }

  function computeSearchWindow(query) {
    const D = query.date;
    const startMin = hhmmToMin(query.time?.start);
    const endMin = hhmmToMin(query.time?.end);
    const targetMin = hhmmToMin(query.time?.target);
    if (!parseIsoDate(D) || startMin === null || endMin === null || targetMin === null) return null;

    let startDate = D;
    let endDate = D;
    const targetDate = D;

    if (startMin > endMin) {
      if (targetMin <= endMin) {
        startDate = addDays(D, -1);
      } else {
        endDate = addDays(D, 1);
      }
    }

    return {
      date: D,
      startDate,
      endDate,
      targetDate,
      startMin,
      endMin,
      targetMin,
      windowStart: kstEpochMinutes(startDate, query.time.start),
      windowEnd: kstEpochMinutes(endDate, query.time.end),
      targetEpoch: kstEpochMinutes(targetDate, query.time.target),
    };
  }

  function formatDiffText(diff) {
    if (diff === 0) return "정시";
    return diff > 0 ? `${diff}분 뒤` : `${Math.abs(diff)}분 전`;
  }

  function prepareQuestions(query, workplaces, labelFn = defaultWorkplaceLabel) {
    const questions = (query.questions || []).map(cloneQuestion);
    const hasWpList = Array.isArray(workplaces) && workplaces.length > 0;
    const known = hasWpList ? workplaces.flatMap(membersOf) : [];
    const available = (name) => membersOf(name).some((member) => known.includes(member));
    if (hasWpList && CHEONAN_MEMBERS.every((name) => known.includes(name))) {
      workplaces = [...new Set(workplaces.map((name) => CHEONAN_MEMBERS.includes(name) ? CHEONAN : name))];
    }
    if (hasWpList) {
      for (const q of questions) {
        if (q.field === "workplace" && q.options.length) {
          // With one Cheonan company in this timetable, offer that company instead of the pair.
          const filtered = q.options.filter((opt) => available(opt.patch?.workplace))
            .flatMap((opt) => opt.patch.workplace !== CHEONAN || workplaces.includes(CHEONAN) ? opt
              : workplaceOptions(CHEONAN_MEMBERS.filter((name) => known.includes(name)), labelFn));
          q.options = filtered.length ? filtered : workplaceOptions(workplaces, labelFn);
        }
      }
    }
    if (questions.length) return questions;

    const missing = [];
    if (!parseIsoDate(query.date)) {
      missing.push({ field: "date", message: "어느 날짜 시간표를 찾으시나요?", options: [] });
    }
    if (!query.time || !validHHMM(query.time.start) || !validHHMM(query.time.end) || !validHHMM(query.time.target)) {
      missing.push({ field: "time", message: "몇 시쯤 타시나요? 오전·오후와 함께 말씀해 주세요.", options: [] });
    }
    if (query.direction !== "출근" && query.direction !== "퇴근") {
      missing.push({
        field: "direction",
        message: "출근과 퇴근 중 어느 방향인가요?",
        options: [
          { label: "출근", patch: { direction: "출근" } },
          { label: "퇴근", patch: { direction: "퇴근" } },
        ],
      });
    }
    if (!query.workplace || (hasWpList && !available(query.workplace))) {
      missing.push({
        field: "workplace",
        message: "어느 사업장 통근버스인가요?",
        options: workplaceOptions(hasWpList ? workplaces : DEFAULT_WORKPLACES, labelFn),
      });
    }
    const hasStationNames = Array.isArray(query.stationNames) && query.stationNames.length > 0;
    if (!query.stop && !hasStationNames) {
      missing.push({ field: "stop", message: "어느 정류장에서 타시거나 내리시나요?", options: [] });
    }
    return missing;
  }

  function resolve(schedule, query, { model, workplaces, now = new Date() } = {}) {
    const m = model || global.ShuttleMobileModel;
    if (!query || typeof query !== "object") {
      return {
        status: "question",
        questions: [{ field: "text", message: "찾을 셔틀 내용을 입력해 주세요.", options: [] }],
        notices: [],
        unknownTimeCount: 0,
        candidates: [],
      };
    }

    const initialQuestions = prepareQuestions(query, workplaces, m?.workplaceLabel || defaultWorkplaceLabel);
    if (initialQuestions.length) {
      return {
        status: "question",
        questions: initialQuestions,
        notices: [],
        unknownTimeCount: 0,
        candidates: [],
      };
    }

    const win = computeSearchWindow(query);
    if (!win) {
      return {
        status: "question",
        questions: [{ field: "time", message: "시각 형식을 확인해 주세요.", options: [] }],
        notices: [],
        unknownTimeCount: 0,
        candidates: [],
      };
    }

    const kst = kstParts(now);
    const todayIso = formatDate(kst.year, kst.month, kst.day);
    const tomorrowIso = addDays(todayIso, 1);
    const nowMin = nowEpochMinutes(now);

    if (!query.allowPast) {
      const checkEpoch = query.time.kind === "range" || query.time.kind === "after" ? win.windowEnd : win.targetEpoch;
      if (win.date < todayIso || (win.date === todayIso && checkEpoch < nowMin)) {
        return {
          status: "question",
          questions: [{
            field: "date",
            message: "요청하신 시각은 이미 지났습니다. 내일이나 오늘 시간표를 선택해 주세요.",
            options: [
              { label: `내일 (${dateLabel(tomorrowIso)})`, patch: { date: tomorrowIso } },
              { label: "그래도 오늘 시간표 보기", patch: { allowPast: true } },
            ],
          }],
          notices: ["요청하신 오늘 탑승 시각이 이미 지났습니다."],
          unknownTimeCount: 0,
          candidates: [],
        };
      }
    }

    const serviceDates = [];
    const seenDates = new Set();
    const pushServiceDate = (iso) => {
      if (iso && !seenDates.has(iso)) {
        seenDates.add(iso);
        serviceDates.push(iso);
      }
    };
    const needsPrev = win.startDate < win.date || win.startMin < OVERNIGHT_END || win.targetMin < OVERNIGHT_END;
    const needsNext = win.endDate > win.date;
    if (needsPrev) pushServiceDate(addDays(win.date, -1));
    pushServiceDate(win.date);
    if (needsNext) pushServiceDate(addDays(win.date, 1));

    const notices = [];
    const seenNotices = new Set();
    const pushNotice = (text) => {
      if (typeof text === "string" && text.trim() && !seenNotices.has(text)) {
        seenNotices.add(text);
        notices.push(text);
      }
    };

    const views = serviceDates.map((serviceDate) => {
      const view = m.serviceView(schedule, query.workplace, { mode: "날짜 선택", date: serviceDate });
      pushNotice(view.notice);
      return { serviceDate, view };
    });

    const hasStationNames = Array.isArray(query.stationNames) && query.stationNames.length > 0;
    const fixedNameSet = hasStationNames ? new Set(query.stationNames.map(m.stopKey)) : null;
    const stopTerm = normalizeKey(query.stop);

    const viewData = [];
    const allNameMatches = [];
    const allFinalMatched = [];
    const allStations = [];

    for (const { serviceDate, view } of views) {
      const rawStations = m.stopsFor(view.routes || [], query.workplace, query.direction);
      const nonDestStations = [];
      for (const station of rawStations) {
        if (station.is_destination) continue;
        const trips = (station.trips || []).filter(({ stop }) => !stop.is_destination);
        if (trips.length) nonDestStations.push({ ...station, trips });
      }

      allStations.push(...nonDestStations);

      if (hasStationNames) {
        const matched = nonDestStations.filter((s) => fixedNameSet.has(m.stopKey(s.name)));
        allFinalMatched.push(...matched);
        viewData.push({ serviceDate, view, matched });
        continue;
      }

      const searched = m.search(nonDestStations, query.stop);
      const nameMatched = searched.filter((s) => normalizeKey(s.name).includes(stopTerm));
      allNameMatches.push(...nameMatched);

      let matched = nameMatched;
      if (query.exit !== null && query.exit !== undefined) {
        matched = nameMatched.filter((s) => extractExitNumbers(s.name).has(query.exit));
      }
      allFinalMatched.push(...matched);
      viewData.push({ serviceDate, view, matched });
    }

    if (!hasStationNames && query.exit !== null && query.exit !== undefined && !allFinalMatched.length && allNameMatches.length) {
      const similar = groupStationNames(allNameMatches, m.stopKey);
      const similarNames = similar.flat();
      const options = similar.slice(0, 8).map((names) => ({
        label: names[0],
        patch: { stop: names[0], exit: null, stationNames: names },
      }));
      if (similar.length > 8) {
        options.push({
          label: "모두 보기",
          patch: { exit: null, stationNames: similarNames },
        });
      }
      return {
        status: "question",
        questions: [{
          field: "stop",
          message: `'${query.stop} ${query.exit}번 출구' 정류장을 찾지 못했습니다. 비슷한 정류장 중에서 선택해 주세요.`,
          options,
        }],
        notices,
        unknownTimeCount: 0,
        candidates: [],
      };
    }

    if (!hasStationNames) {
      if (!allFinalMatched.length && views.some(({ view }) => !view.infoOnly)) {
        const near = similarStations(allStations, query.stop, query.exit, m.stopKey);
        return {
          status: "question",
          questions: [{
            field: "stop",
            message: `'${query.stop}' 정류장을 찾지 못했습니다. ${near.length ? "혹시 이 정류장인가요?" : "잘못 인식됐다면 정류장 이름을 다시 말씀해 주세요."}`,
            options: near.map((names) => ({ label: names[0], patch: { stop: names[0], exit: null, stationNames: names } })),
          }],
          notices,
          unknownTimeCount: 0,
          candidates: [],
        };
      }
      const groups = groupStationNames(allFinalMatched, m.stopKey);
      const uniqueNames = groups.flat();
      if (groups.length > 1) {
        const options = groups.slice(0, 8).map((names) => ({
          label: names[0],
          patch: { stationNames: names },
        }));
        options.push({
          label: "모두 보기",
          patch: { stationNames: uniqueNames },
        });
        return {
          status: "question",
          questions: [{
            field: "stop",
            message: `'${query.stop}'에 해당하는 정류장이 여러 개입니다. 어느 정류장인가요?`,
            options,
          }],
          notices,
          unknownTimeCount: 0,
          candidates: [],
        };
      }
    }

    const idsByName = new Map();
    for (const s of allFinalMatched) {
      const key = m.stopKey(s.name);
      if (!idsByName.has(key)) idsByName.set(key, new Set());
      idsByName.get(key).add(s.id);
    }
    if ([...idsByName.values()].some((ids) => ids.size > 1)) {
      pushNotice("같은 이름의 정류장이 여러 곳 있습니다. 탑승 위치를 함께 확인해 주세요.");
    }

    const range = { start: query.time.start, end: query.time.end };
    const unknownKeys = new Set();
    const seenCandidates = new Set();
    const candidates = [];
    let departed = 0;

    for (const { serviceDate, matched } of viewData) {
      if (query.direction === "출근") {
        for (const station of matched) {
          for (const { trip, stop } of station.trips) {
            if (stop.is_destination || m.stopTime(stop)) continue;
            const dep = validHHMM(trip.departure);
            const relevant = serviceDate === win.date
              || (serviceDate < win.date && dep >= "18:00")
              || (serviceDate > win.date && dep && dep <= "06:00");
            if (relevant) {
              unknownKeys.add(JSON.stringify([serviceDate, trip.id, stop.order ?? null]));
            }
          }
        }
      }

      const timeFilteredStations = m.filterStops(matched, "ALL", range);
      for (const station of timeFilteredStations) {
        const entries = m.orderedEntries(station, "ALL", range);
        for (const { trip, stop } of entries) {
          if (stop.is_destination || !m.matchesStopTime(stop, range, trip)) continue;

          const boardTime = query.direction === "출근" ? m.stopTime(stop) : validHHMM(trip.departure);
          if (!boardTime) continue;

          const dep = validHHMM(trip.departure);
          const boardingDate = query.direction === "출근" && dep && boardTime < dep
            ? addDays(serviceDate, 1)
            : serviceDate;

          const boardEpoch = kstEpochMinutes(boardingDate, boardTime);
          if (boardEpoch === null || boardEpoch < win.windowStart || boardEpoch > win.windowEnd) continue;

          const dedupKey = JSON.stringify([serviceDate, trip.id, stop.order ?? null]);
          if (seenCandidates.has(dedupKey)) continue;
          seenCandidates.add(dedupKey);
          if (!query.allowPast && boardEpoch < nowMin) { departed++; continue; }

          const differenceMinutes = boardEpoch - win.targetEpoch;
          const reasons = [`정류장 이름 일치 · ${stop.name}`];
          if (query.exit !== null && query.exit !== undefined && extractExitNumbers(stop.name).has(query.exit)) {
            reasons.push(`${query.exit}번 출구 일치`);
          }
          if (query.direction === "퇴근") {
            const stopInfo = m.timeLabel(query.direction, trip, stop);
            const desired = query.time.kind === "range" ? `${query.time.start}~${query.time.end}` : query.time.target;
            reasons.push(`희망 ${desired} · 사업장 출발 ${boardTime} (${formatDiffText(differenceMinutes)}) · 정류장 ${stopInfo}`);
          } else {
            const desired = query.time.kind === "range" ? `${query.time.start}~${query.time.end}` : query.time.target;
            reasons.push(`희망 ${desired} · 승차 ${boardTime} (${formatDiffText(differenceMinutes)})`);
          }
          reasons.push(`${query.direction} · ${m.workplaceLabel(trip.workplace)}`);
          reasons.push(boardingDate === serviceDate
            ? `${dateLabel(serviceDate)} 운행`
            : `${dateLabel(serviceDate)} 운행 · ${dateLabel(boardingDate)} 탑승`);

          candidates.push({
            workplace: trip.workplace,
            direction: query.direction,
            serviceDate,
            boardingDate,
            time: boardTime,
            station,
            trip,
            stop,
            differenceMinutes,
            reasons,
            _boardEpoch: boardEpoch,
          });
        }
      }
    }

    if (departed) pushNotice(`이미 지난 ${departed}회차는 제외했습니다.`);

    candidates.sort((a, b) =>
      Math.abs(a.differenceMinutes) - Math.abs(b.differenceMinutes)
      || a._boardEpoch - b._boardEpoch
      || a.time.localeCompare(b.time)
      || String(a.trip.name || "").localeCompare(String(b.trip.name || ""), "ko")
      || (a.stop.order ?? 0) - (b.stop.order ?? 0)
    );

    const cleanedCandidates = candidates.map(({ _boardEpoch, ...rest }) => rest);
    const mainView = views.find((v) => v.serviceDate === win.date);
    const status = cleanedCandidates.length > 0
      ? "results"
      : (mainView?.view.infoOnly || views.every((v) => v.view.infoOnly))
        ? "unavailable"
        : "empty";

    return {
      status,
      questions: [],
      notices,
      unknownTimeCount: unknownKeys.size,
      candidates: cleanedCandidates,
    };
  }

  const voiceQuery = { parse, answer, refine, followUp, resolve };
  if (typeof module === "object" && module.exports) module.exports = voiceQuery;
  else global.ShuttleVoiceQuery = voiceQuery;
})(globalThis);
