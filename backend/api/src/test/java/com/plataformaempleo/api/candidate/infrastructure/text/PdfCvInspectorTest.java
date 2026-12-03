package com.plataformaempleo.api.candidate.infrastructure.text;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.plataformaempleo.api.candidate.domain.port.out.CvInspector.Result;
import com.plataformaempleo.common.domain.DomainException;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.junit.jupiter.api.Test;

class PdfCvInspectorTest {
    private final PdfCvInspector inspector = new PdfCvInspector();

    @Test void distingueDocumentosConIndiciosYSinTexto() throws Exception {
        assertThat(inspector.inspect(pdf("Educacion y proyectos"))).isEqualTo(Result.CV_INDICATORS);
        assertThat(inspector.inspect(pdf("Informe de laboratorio"))).isEqualTo(Result.FEW_INDICATORS);
        assertThat(inspector.inspect(pdf(null))).isEqualTo(Result.NO_TEXT);
    }

    @Test void rechazaUnArchivoDaniado() {
        assertThatThrownBy(() -> inspector.inspect("%PDF-1.7 roto".getBytes(StandardCharsets.US_ASCII)))
                .isInstanceOf(DomainException.class).extracting(e -> ((DomainException) e).code()).isEqualTo("cv.file.unreadable");
    }

    private static byte[] pdf(String text) throws Exception {
        try (PDDocument doc = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PDPage page = new PDPage(); doc.addPage(page);
            if (text != null) try (PDPageContentStream stream = new PDPageContentStream(doc, page)) {
                stream.beginText(); stream.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                stream.newLineAtOffset(60, 700); stream.showText(text); stream.endText();
            }
            doc.save(out); return out.toByteArray();
        }
    }
}
