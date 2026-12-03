package com.plataformaempleo.api.candidate;

import java.nio.charset.StandardCharsets;
import java.io.ByteArrayOutputStream;
import java.util.Locale;

/** PDF mínimos y sintéticos para pruebas: no contienen datos de ninguna persona. */
public final class SyntheticPdf {

    private SyntheticPdf() {
    }

    /** PDF estructuralmente válido y determinista; marker cambia el hash. */
    public static byte[] of(String marker) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.writeBytes(("%PDF-1.7\n% " + marker.replaceAll("[^a-zA-Z0-9_-]", "_") + "\n").getBytes(StandardCharsets.US_ASCII));
        int[] offsets = new int[4];
        String[] objects = { "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
                "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
                "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>\nendobj\n" };
        for (int i = 0; i < objects.length; i++) { offsets[i + 1] = out.size(); out.writeBytes(objects[i].getBytes(StandardCharsets.US_ASCII)); }
        int xref = out.size();
        out.writeBytes("xref\n0 4\n0000000000 65535 f \n".getBytes(StandardCharsets.US_ASCII));
        for (int i = 1; i <= 3; i++) out.writeBytes(String.format(Locale.ROOT, "%010d 00000 n \n", offsets[i]).getBytes(StandardCharsets.US_ASCII));
        out.writeBytes(("trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n" + xref + "\n%%EOF\n").getBytes(StandardCharsets.US_ASCII));
        return out.toByteArray();
    }

    /** Un PDF que ocupa exactamente {@code size} bytes. */
    public static byte[] ofSize(int size) {
        byte[] bytes = new byte[size];
        byte[] header = "%PDF-1.7\n".getBytes(StandardCharsets.US_ASCII);
        System.arraycopy(header, 0, bytes, 0, header.length);
        for (int i = header.length; i < size; i++) {
            bytes[i] = ' ';
        }
        return bytes;
    }
}
