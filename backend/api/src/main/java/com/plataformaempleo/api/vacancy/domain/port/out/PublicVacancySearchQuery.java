package com.plataformaempleo.api.vacancy.domain.port.out;

import com.plataformaempleo.api.vacancy.domain.model.OfferDetails;
import com.plataformaempleo.api.vacancy.domain.model.Vacancy;
import com.plataformaempleo.common.domain.DomainException;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.Currency;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** Puerto de lectura pública: nunca incluye datos de candidatos ni criterios internos adicionales. */
public interface PublicVacancySearchQuery {
    Page search(Filter filter);

    enum Order { RECIENTES, ANTIGUAS, TITULO }

    record Filter(String text, String location, Vacancy.Modality modality, OfferDetails.ContractType contract,
                  String experience, Instant publishedFrom, String currency, OfferDetails.SalaryPeriod salaryPeriod,
                  BigDecimal salaryMin, BigDecimal salaryMax, Order order, int page, int size) {
        public Filter {
            text = clean(text, 120);
            location = clean(location, 100);
            experience = clean(experience, 120);
            currency = clean(currency, 3);
            if (currency != null) currency = currency.toUpperCase(Locale.ROOT);
            if (page < 1 || size < 1 || size > 100 || order == null) throw invalid();
            boolean salary = currency != null || salaryPeriod != null || salaryMin != null || salaryMax != null;
            if (salary) {
                if (currency == null || salaryPeriod == null || (salaryMin == null && salaryMax == null)
                        || invalidAmount(salaryMin) || invalidAmount(salaryMax)
                        || (salaryMin != null && salaryMax != null && salaryMin.compareTo(salaryMax) > 0)) throw invalid();
                try { Currency.getInstance(currency); } catch (IllegalArgumentException ex) { throw invalid(); }
            }
        }

        private static boolean invalidAmount(BigDecimal amount) {
            return amount != null && (amount.signum() < 0 || amount.scale() > 2
                    || amount.compareTo(new BigDecimal("999999999999.99")) > 0);
        }

        private static String clean(String value, int max) {
            if (value == null || value.isBlank()) return null;
            String clean = value.strip();
            if (clean.codePointCount(0, clean.length()) > max) throw invalid();
            return clean;
        }

        private static DomainException invalid() {
            return new DomainException("vacancy.search.invalid", "Revisa los filtros, el salario y la página de búsqueda");
        }
    }

    record Summary(UUID id, String title, String companyName, String location, Vacancy.Modality modality,
                   Instant publishedAt, OfferDetails.ContractType contractType, OfferDetails.WorkSchedule workSchedule,
                   String experienceLevel, BigDecimal salaryMin, BigDecimal salaryMax, String currency,
                   OfferDetails.SalaryPeriod salaryPeriod) { }

    record Page(List<Summary> items, long total) {
        public Page { items = List.copyOf(items); }
    }
}
