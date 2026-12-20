package local.samsungshuttle.uvislauncher;

public final class TripRequestTest {
    static void check(String key, String value, boolean expected) {
        if (TripRequest.valid(key, value) != expected) throw new AssertionError(key);
    }

    public static void main(String[] args) {
        check("company", "삼성전자(온양/천안)", true);
        check("company", "삼성SDI(기흥)", true);
        check("company", "unknown", false);
        check("direction", "출근", true);
        check("direction", "셔틀", false);
        check("day", "평일", true);
        check("day", " ", false);
        check("order", "14", true);
        check("order", "0", false);
        check("order", "2.5", false);
        check("departure", "22:30", true);
        check("departure", "24:00", false);
        check("summary", "정류장\n가짜 안내", false);
        check("stop", "정류장\u202e", false);
        check("route", new String(new char[161]).replace('\0','A'), false);
        check("other", "value", false);
    }
}
