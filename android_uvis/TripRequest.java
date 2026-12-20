package local.samsungshuttle.uvislauncher;

import android.util.JsonReader;
import android.util.JsonToken;
import java.io.StringReader;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

final class TripRequest {
    static boolean valid(String key, String value) {
        if (value == null || value.trim().isEmpty() || value.length() > (key.equals("summary") ? 6000 : 160)
                || value.matches("(?s).*[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}].*")) return false;
        switch (key) {
            case "company": return value.matches("삼성전자\\(온양/천안\\)|삼성SDI\\(천안\\)|삼성SDI\\(기흥\\)");
            case "day": return value.matches("월요일|평일|토요일|휴일|패밀리데이");
            case "direction": return value.matches("출근|퇴근");
            case "departure": return value.matches("([01][0-9]|2[0-3]):[0-5][0-9]");
            case "order": return value.matches("[1-9][0-9]{0,3}");
            case "route": case "stop": case "summary": return true;
            default: return false;
        }
    }

    static JSONObject parse(String raw) throws Exception {
        if (raw == null || raw.length() > 6000) throw new IllegalArgumentException();
        Set<String> missing = new HashSet<>(Arrays.asList("company","direction","day","route",
                "departure","stop","order","segment","summary"));
        JSONObject result = new JSONObject();
        try (JsonReader reader = new JsonReader(new StringReader(raw))) {
            reader.beginObject();
            while (reader.hasNext()) {
                String key = reader.nextName();
                if (!missing.remove(key)) throw new IllegalArgumentException();
                if (key.equals("segment")) {
                    if (reader.peek()!=JsonToken.BOOLEAN) throw new IllegalArgumentException();
                    result.put(key,reader.nextBoolean());
                } else {
                    boolean number = key.equals("order");
                    if (reader.peek()!=(number ? JsonToken.NUMBER : JsonToken.STRING))
                        throw new IllegalArgumentException();
                    String value = reader.nextString();
                    if (!valid(key,value)) throw new IllegalArgumentException();
                    if (number) result.put(key,Integer.parseInt(value));
                    else result.put(key,value);
                }
            }
            reader.endObject();
            if (!missing.isEmpty() || reader.peek()!=JsonToken.END_DOCUMENT) throw new IllegalArgumentException();
        }
        return result;
    }
}
