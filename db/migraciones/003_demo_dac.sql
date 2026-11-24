-- Tabla de prueba para la demostración DAC (P07). Vive en un esquema aparte para que
-- auditor_demo nunca tenga USAGE sobre el esquema mantenix.
-- auditor_demo empieza sin SELECT; `npm run demo:p07` concede, verifica, revoca y vuelve a verificar.

CREATE SCHEMA demo;
GRANT USAGE ON SCHEMA demo TO auditor_demo;

CREATE TABLE demo.prueba_dac (
  id    integer PRIMARY KEY,
  nota  text NOT NULL
);

INSERT INTO demo.prueba_dac (id, nota) VALUES
  (1, 'Registro de prueba para la demostración DAC'),
  (2, 'Solo se puede leer mientras dure el GRANT');
