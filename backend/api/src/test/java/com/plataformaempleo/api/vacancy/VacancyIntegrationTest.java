package com.plataformaempleo.api.vacancy;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.plataformaempleo.api.TestcontainersConfig;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

/** Vacantes de punta a punta contra PostgreSQL real (criterios en JSONB). Datos sintéticos. */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(TestcontainersConfig.class)
class VacancyIntegrationTest {

    @Test
    void guardaCondicionesYLasPublicaSoloTrasCompletarLaOferta() throws Exception {
        String token = companyAdmin("Empresa oferta sintética");
        var body = new java.util.HashMap<String, Object>(vacancy("Oferta completa", CRITERIA));
        body.put("offer", Map.of("area", "Tecnología"));
        var created = send(HttpMethod.POST, "/api/v1/companies/me/vacancies", body, token);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String id = json.readTree(created.getBody()).get("id").asText();
        assertThat(send(HttpMethod.POST, "/api/v1/companies/me/vacancies/" + id + "/publish", null, token).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var offer = new java.util.HashMap<String, Object>();
        offer.put("contractType", "INDEFINITE"); offer.put("workSchedule", "FULL_TIME");
        offer.put("responsibilities", "Desarrollar servicios"); offer.put("requirements", "Experiencia con Java");
        offer.put("benefits", "Formación continua"); offer.put("salaryMin", 1200); offer.put("salaryMax", 2000);
        offer.put("currency", "USD"); offer.put("salaryPeriod", "MONTH");
        body.put("offer", offer);
        assertThat(send(HttpMethod.PUT, "/api/v1/companies/me/vacancies/" + id, body, token).getStatusCode()).isEqualTo(HttpStatus.OK);
        var stored = json.readTree(send(HttpMethod.GET, "/api/v1/companies/me/vacancies/" + id, null, token).getBody()).get("offer");
        assertThat(stored.get("salaryMax").decimalValue()).isEqualByComparingTo("2000");
        assertThat(send(HttpMethod.POST, "/api/v1/companies/me/vacancies/" + id + "/publish", null, token).getStatusCode()).isEqualTo(HttpStatus.OK);
        var published = json.readTree(send(HttpMethod.GET, "/api/v1/vacancies/" + id, null, null).getBody()).get("offer");
        assertThat(published.get("benefits").asText()).isEqualTo("Formación continua");
        assertThat(published.get("contractType").asText()).isEqualTo("INDEFINITE");
        offer.put("salaryMax", 1000);
        assertThat(send(HttpMethod.POST, "/api/v1/companies/me/vacancies", body, token).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
    }

    private static final String PASSWORD = "frase-sintetica-larga";

    @Autowired
    private TestRestTemplate http;

    @Autowired
    private ObjectMapper json;

    @Autowired
    private JdbcTemplate jdbc;

    private static Map<String, Object> vacancy(String title, List<Map<String, Object>> criteria) {
        return Map.of("title", title, "description", "Equipo de pagos con Spring Boot y PostgreSQL.",
                "location", "Lima", "modality", "HIBRIDO", "criteria", criteria);
    }

    private static final List<Map<String, Object>> CRITERIA = List.of(
            Map.of("label", "Spring Boot", "question", "¿Tiene experiencia profesional con Spring Boot?", "kind", "YES_NO"),
            Map.of("label", "Años en Java", "question", "¿Cuántos años de experiencia tiene con Java?", "kind", "CHOICE",
                    "options", List.of("Más de 3", "1 a 3", "Menos de 1")));

    @Test
    void crearEditarPublicarYCerrarConVisibilidadPublica() throws Exception {
        String token = companyAdmin("Andina Cargo");
        String title = "Backend Java " + UUID.randomUUID();

        var created = send(HttpMethod.POST, "/api/v1/companies/me/vacancies", vacancy(title, List.of()), token);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String id = json.readTree(created.getBody()).get("id").asText();
        assertThat(json.readTree(created.getBody()).get("status").asText()).isEqualTo("DRAFT");

        // Un borrador no es público y no se publica sin criterios.
        assertThat(send(HttpMethod.GET, "/api/v1/vacancies/" + id, null, null).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        var noCriteria = send(HttpMethod.POST, "/api/v1/companies/me/vacancies/" + id + "/publish", null, token);
        assertThat(json.readTree(noCriteria.getBody()).get("code").asText()).isEqualTo("vacancy.criteria.required");

        var edited = send(HttpMethod.PUT, "/api/v1/companies/me/vacancies/" + id, vacancy(title, CRITERIA), token);
        JsonNode criteria = json.readTree(edited.getBody()).get("criteria");
        assertThat(criteria).hasSize(2);
        assertThat(criteria.get(0).get("key").asText()).isEqualTo("q1");
        assertThat(criteria.get(0).get("options").toString()).isEqualTo("[\"Sí\",\"No\"]");

        assertThat(send(HttpMethod.POST, "/api/v1/companies/me/vacancies/" + id + "/publish", null, token).getStatusCode())
                .isEqualTo(HttpStatus.OK);

        // Pública y sin sesión: aparece en la lista y su detalle trae las preguntas y el nombre de la empresa.
        JsonNode list = json.readTree(send(HttpMethod.GET, "/api/v1/vacancies", null, null).getBody());
        assertThat(list.findValuesAsText("title")).contains(title);
        JsonNode detail = json.readTree(send(HttpMethod.GET, "/api/v1/vacancies/" + id, null, null).getBody());
        assertThat(detail.get("companyName").asText()).isEqualTo("Andina Cargo");
        assertThat(detail.get("criteria").get(1).get("options")).hasSize(3);
        assertThat(detail.has("createdBy")).isFalse();

        // Publicada ya no se edita; al cerrarla deja de ser pública.
        assertThat(send(HttpMethod.PUT, "/api/v1/companies/me/vacancies/" + id, vacancy(title, CRITERIA), token)
                .getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        send(HttpMethod.POST, "/api/v1/companies/me/vacancies/" + id + "/close", null, token);
        var closed = send(HttpMethod.GET, "/api/v1/vacancies/" + id, null, null);
        assertThat(closed.getStatusCode()).isEqualTo(HttpStatus.GONE);
        assertThat(json.readTree(closed.getBody()).get("code").asText()).isEqualTo("vacancy.closed");
    }

    @Test
    void buscaEnTodasLasVacantesConFiltrosYTotalSinMezclarMonedas() throws Exception {
        String marker = UUID.randomUUID().toString().replace("-", "");
        String token = companyAdmin("Empresa Sintética " + marker);
        var body = new java.util.HashMap<String, Object>(vacancy("Ingeniero " + marker, CRITERIA));
        body.put("location", "Quito"); body.put("modality", "REMOTO");
        body.put("offer", Map.of("contractType", "INDEFINITE", "workSchedule", "FULL_TIME",
                "responsibilities", "Desarrollar servicios", "requirements", "Java y experiencia",
                "experienceLevel", "Senior", "salaryMin", 1200, "salaryMax", 2000,
                "currency", "USD", "salaryPeriod", "MONTH"));
        String id = json.readTree(send(HttpMethod.POST, "/api/v1/companies/me/vacancies", body, token).getBody()).get("id").asText();
        assertThat(send(HttpMethod.POST, "/api/v1/companies/me/vacancies/" + id + "/publish", null, token).getStatusCode()).isEqualTo(HttpStatus.OK);
        jdbc.update("""
                insert into vacancies (id, company_id, created_by, title, description, location, modality, status,
                                       criteria, created_at, updated_at, published_at, offer_details)
                select gen_random_uuid(), company_id, created_by, title || ' ' || n, description, location, modality,
                       status, criteria, created_at, updated_at, published_at - n * interval '1 minute', offer_details
                  from vacancies cross join generate_series(1, 103) n where id = ?
                """, UUID.fromString(id));
        String filters = "q=" + marker + "&ubicacion=quito&modalidad=REMOTO&contrato=INDEFINITE&experiencia=senior"
                + "&moneda=USD&periodo=MONTH&salarioMin=1800&salarioMax=3000";
        var secondPage = send(HttpMethod.GET, "/api/v1/vacancies?" + filters + "&pagina=2&tamano=12", null, null);
        assertThat(secondPage.getStatusCode()).isEqualTo(HttpStatus.OK);
        assertThat(secondPage.getHeaders().getFirst("X-Total-Count")).isEqualTo("104");
        JsonNode items = json.readTree(secondPage.getBody());
        assertThat(items).hasSize(12);
        assertThat(items.get(0).get("contractType").asText()).isEqualTo("INDEFINITE");
        assertThat(items.get(0).get("salaryMax").decimalValue()).isEqualByComparingTo("2000");
        var accentInsensitive = send(HttpMethod.GET, "/api/v1/vacancies?q=sintetica+" + marker + "&pagina=1&tamano=5", null, null);
        assertThat(accentInsensitive.getHeaders().getFirst("X-Total-Count")).isEqualTo("104");
        var wrongCurrency = send(HttpMethod.GET, "/api/v1/vacancies?q=" + marker + "&moneda=EUR&periodo=MONTH&salarioMin=1000&pagina=1", null, null);
        assertThat(wrongCurrency.getHeaders().getFirst("X-Total-Count")).isEqualTo("0");
        var tooHigh = send(HttpMethod.GET, "/api/v1/vacancies?q=" + marker + "&moneda=USD&periodo=MONTH&salarioMin=2100&pagina=1", null, null);
        assertThat(tooHigh.getHeaders().getFirst("X-Total-Count")).isEqualTo("0");
        assertThat(send(HttpMethod.GET, "/api/v1/vacancies?salarioMin=1000&pagina=1", null, null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(send(HttpMethod.GET, "/api/v1/vacancies?pagina=0", null, null).getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        var future = send(HttpMethod.GET, "/api/v1/vacancies?q=" + marker + "&desde=2099-01-01T00:00:00Z", null, null);
        assertThat(future.getHeaders().getFirst("X-Total-Count")).isEqualTo("0");
        assertThat(json.readTree(send(HttpMethod.GET, "/api/v1/vacancies", null, null).getBody()).isArray()).isTrue();
    }

    @Test
    void otraEmpresaYUnCandidatoNoAccedenALasVacantesDeLaEmpresa() throws Exception {
        String tokenA = companyAdmin("Empresa A");
        String tokenB = companyAdmin("Empresa B");
        String id = json.readTree(send(HttpMethod.POST, "/api/v1/companies/me/vacancies",
                vacancy("Vacante de A", CRITERIA), tokenA).getBody()).get("id").asText();

        var fromB = send(HttpMethod.GET, "/api/v1/companies/me/vacancies/" + id, null, tokenB);
        assertThat(fromB.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(send(HttpMethod.POST, "/api/v1/companies/me/vacancies/" + id + "/publish", null, tokenB)
                .getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(json.readTree(send(HttpMethod.GET, "/api/v1/companies/me/vacancies", null, tokenB).getBody()))
                .isEmpty();

        String candidate = "cand-" + UUID.randomUUID() + "@ejemplo.test";
        send(HttpMethod.POST, "/api/v1/auth/register", Map.of("email", candidate, "password", PASSWORD), null);
        String candidateToken = login(candidate);
        assertThat(send(HttpMethod.POST, "/api/v1/companies/me/vacancies", vacancy("X Y Z", CRITERIA), candidateToken)
                .getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(send(HttpMethod.GET, "/api/v1/companies/me/vacancies", null, null).getStatusCode())
                .isEqualTo(HttpStatus.UNAUTHORIZED);
    }

    @Test
    void datosNoValidosSonUn400ConCodigo() throws Exception {
        String token = companyAdmin("Andina");
        var bad = send(HttpMethod.POST, "/api/v1/companies/me/vacancies", vacancy("Título válido", List.of(
                Map.of("label", "Inglés", "question", "¿Qué nivel de inglés tiene?", "kind", "CHOICE", "options", List.of("B2")))),
                token);
        assertThat(bad.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST);
        assertThat(json.readTree(bad.getBody()).get("code").asText()).isEqualTo("vacancy.criterion.invalid");
    }

    // ---- utilidades ----

    private String companyAdmin(String companyName) throws Exception {
        String email = "admin-" + UUID.randomUUID() + "@ejemplo.test";
        send(HttpMethod.POST, "/api/v1/companies",
                Map.of("companyName", companyName, "email", email, "password", PASSWORD), null);
        return login(email);
    }

    private String login(String email) throws Exception {
        var response = send(HttpMethod.POST, "/api/v1/auth/login", Map.of("email", email, "password", PASSWORD), null);
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.OK);
        return json.readTree(response.getBody()).get("accessToken").asText();
    }

    private ResponseEntity<String> send(HttpMethod method, String path, Object body, String bearer) {
        HttpHeaders headers = new HttpHeaders();
        headers.setAccept(List.of(MediaType.APPLICATION_JSON, MediaType.APPLICATION_PROBLEM_JSON));
        if (body != null) {
            headers.setContentType(MediaType.APPLICATION_JSON);
        }
        if (bearer != null) {
            headers.setBearerAuth(bearer);
        }
        return http.exchange(path, method, new HttpEntity<>(body, headers), String.class);
    }
}
