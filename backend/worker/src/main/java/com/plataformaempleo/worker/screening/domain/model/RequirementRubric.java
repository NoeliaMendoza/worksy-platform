package com.plataformaempleo.worker.screening.domain.model;

import com.plataformaempleo.common.domain.RequirementSpec;
import com.plataformaempleo.common.domain.RequirementSpec.Assessment;
import java.text.Normalizer;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/** Contrasta el juicio documental del proveedor con los pasajes recuperados del CV. */
public final class RequirementRubric {
    private RequirementRubric() { }
    private static final Pattern NEGATION = Pattern.compile("\\b(no (?:tengo|tiene|cuento con|poseo|he tenido) (?:experiencia|conocimientos|certificacion)|no he (?:trabajado|usado|utilizado)|sin experiencia|carezco de experiencia|nunca (?:he )?(?:usado|utilizado|trabajado)|no (?:professional )?experience)\\b");
    private static final Pattern NEGATION_LINK = Pattern.compile("(?:\\s+(?:profesional|laboral|previa|practica|especifica|de|en|usando|con|with|in))*\\s*");
    private static final Pattern TRAINING = Pattern.compile("\\b(aprendiendo|curso|universitari[oa]|academic[oa]|estudiando|tutorial|learning|course|university)\\b");
    private static final Pattern ACTIVITY = Pattern.compile("\\b(experiencia|trabaj\\w*|desarroll\\w*|utilic\\w*|implement\\w*|dise[nñ]\\w*|mantuve|mantengo|creando|proyect\\w*|certific\\w*|acredit\\w*|titul\\w*|nivel|nativ[oa]|fluido|[abc][12]|developed|built|maintained|worked|project|degree|certified)\\b");
    private static final Pattern INTENTION = Pattern.compile("\\b(me gustaria|espero aprender|quiero|aspiro|busco aprender|would like|hope to)\\b");
    private static final Pattern DURATION = Pattern.compile("\\b(\\d{1,3}|un|uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce)\\s+(mes(?:es)?|anos?)\\b");
    private static final Pattern CONTRAST = Pattern.compile("\\s*(?:[,;]|\\b(?:pero|aunque|sin embargo|mientras que)\\b|\\by (?=(?:trabaj|utili|desarroll|no tengo)))\\s*");
    private static final List<String> NUMBERS = List.of("", "un", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce");
    public record Finding(Assessment assessment, List<CvEvidence.Snippet> snippets) { }

    public static Map<String, String> options(Criterion criterion) {
        var spec = criterion.requirement();
        var options = new LinkedHashMap<String, String>();
        String minimum = spec.minimumMonths() == null ? "" : " Mínimo de " + spec.minimumMonths() + " meses con " + criterion.label() + ".";
        options.put("Sí", spec.description() + ". " + spec.evidenceRequired() + "." + minimum);
        options.put("No", "Sin evidencia suficiente para acreditar el requisito.");
        return options;
    }

    public static Finding interpret(Criterion c, List<CvEvidence.Snippet> snippets, String choice, String provider) {
        if (!"Sí".equals(choice) && !"No".equals(choice)) throw new IllegalArgumentException("Opción documental desconocida");
        if ("baseline".equals(provider) || snippets.isEmpty()) return new Finding(Assessment.UNKNOWN, snippets);
        String label = normalize(c.label());
        var clauses = snippets.stream().map(s -> pertinentClause(normalize(s.text()), label)).toList();
        var states = clauses.stream().map(s -> assess(c, s, label, choice.equals("Sí"))).toList();
        if (clauses.stream().anyMatch(s -> NEGATION.matcher(s).find())
                && !states.stream().allMatch(s -> s == Assessment.NOT_MET)) return new Finding(Assessment.UNKNOWN, snippets);
        Assessment best = List.of(Assessment.MET, Assessment.PARTIAL, Assessment.NOT_MET, Assessment.UNKNOWN).stream()
                .filter(states::contains).findFirst().orElse(Assessment.UNKNOWN);
        return new Finding(best, snippets);
    }

    private static Assessment assess(Criterion c, String clause, String label, boolean affirmed) {
        if (clause.isEmpty() || INTENTION.matcher(clause).find()) return Assessment.UNKNOWN;
        var negative = NEGATION.matcher(clause);
        if (negative.find()) {
            int skill = clause.indexOf(label, negative.end());
            boolean linked = skill >= 0 && NEGATION_LINK.matcher(clause.substring(negative.end(), skill)).matches();
            return linked && !affirmed ? Assessment.NOT_MET : Assessment.UNKNOWN;
        }
        if (c.requirement().competencyType() == RequirementSpec.Competency.EXPERIENCE && TRAINING.matcher(clause).find()) {
            return Assessment.PARTIAL;
        }
        if (c.requirement().minimumMonths() != null) {
            Integer months = monthsForSkill(clause, label);
            if (months == null) return Assessment.UNKNOWN;
            if (months < c.requirement().minimumMonths()) return months > 0 ? Assessment.PARTIAL : Assessment.UNKNOWN;
        }
        if (!affirmed || !ACTIVITY.matcher(clause).find() && !DURATION.matcher(clause).find()) return Assessment.UNKNOWN;
        return Assessment.MET;
    }

    private static String pertinentClause(String text, String label) {
        String[] parts = CONTRAST.split(text);
        if (parts.length == 1) return text;
        var matches = java.util.Arrays.stream(parts).filter(s -> s.contains(label)).toList();
        return matches.size() == 1 ? matches.getFirst() : "";
    }

    private static Integer monthsForSkill(String clause, String label) {
        int skill = clause.indexOf(label);
        var found = DURATION.matcher(clause);
        if (skill < 0 || !found.find()) return null;
        String between = skill >= found.end() ? clause.substring(found.end(), skill)
                : skill + label.length() <= found.start() ? clause.substring(skill + label.length(), found.start()) : "";
        if (between.length() > 90 || between.matches(".*\\b(laboral|general|pero|y|otros|otra)\\b.*")) return null;
        String number = found.group(1);
        int value = Character.isDigit(number.charAt(0)) ? Integer.parseInt(number)
                : number.equals("uno") ? 1 : NUMBERS.indexOf(number);
        int months = value * (found.group(2).startsWith("ano") ? 12 : 1);
        return found.find() ? null : months;
    }

    private static String normalize(String text) {
        return Normalizer.normalize(text.toLowerCase(Locale.ROOT), Normalizer.Form.NFD).replaceAll("\\p{M}+", "");
    }
}
