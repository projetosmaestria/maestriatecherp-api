/*** SAX WEB: script_classificacao_tributaria_v180.sql ***/

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 000005***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '000', '000005', 'Operação com EAC destinado à mistura com gasolina A, mas com saída do biocombustível com destinação diversa, observado o art. 179 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '000005');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 000006***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '000', '000006', 'Situações tributadas integralmente pelo IBS e CBS realizadas por autônomo', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '000006');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 200054***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '200', '200054', 'Fornecimento de bem material pela cooperativa de produção agropecuária a associado não sujeito ao regime regular do IBS e da CBS com anulação de créditos referentes ao bem fornecido, observado o art. 271 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'S', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '200054');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 200055***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '200', '200055', 'Fornecimento dos serviços com redução de alíquota de 60% realizado por autônomo, observado o art. 128 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '200055');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 200056***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '200', '200056', 'Fornecimento dos serviços com redução de alíquota de 30% realizado por autônomo, observado o art. 127 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '200056');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 200057***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '200', '200057', 'Venda de automóveis de passageiros de fabricação nacional de, no mínimo, 4 (quatro) portas, inclusive a de acesso ao bagageiro, quando adquiridos por pessoas com deficiência física, visual ou auditiva, com aplicação de alíquota zero sobre todo o preço de venda, observado o disposto no art. 149 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '200057');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 200058***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '200', '200058', 'Venda de automóveis de passageiros de fabricação nacional de, no mínimo, 4 (quatro) portas, inclusive a de acesso ao bagageiro, quando adquiridos por pessoas com deficiência mental severa ou profunda, com aplicação de alíquota zero sobre todo o preço de venda, observado o disposto no art. 149 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '200058');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 200059***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '200', '200059', 'Venda de automóveis de passageiros de fabricação nacional de, no mínimo, 4 (quatro) portas, inclusive a de acesso ao bagageiro, quando adquiridos por pessoas com transtorno do espectro autista, com aplicação de alíquota zero sobre todo o preço de venda, observado o disposto no art. 149 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '200059');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 221002***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '221', '221002', 'Incorporação imobiliária submetida ao regime especial de tributação, observado o art. 485 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '221002');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 221003***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '221', '221003', 'Incorporação imobiliária submetida ao regime especial de tributação, observado o art. 485 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '221003');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 221004***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '221', '221004', 'Alienação de imóvel decorrente de parcelamento do solo, observado o art. 486 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '221004');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 400003***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '400', '400003', 'Bagagens de viajantes e de tripulantes, acompanhadas ou desacompanhadas, observado o art. 94 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '400003');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 400004***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '400', '400004', 'Remessas internacionais, observado o art. 94 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '400004');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 410036***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '410', '410036', 'Descontos financeiros em nota fatura, observado o art. 12 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '410036');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 410037***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '410', '410037', 'Importação os bens materiais sem incidência de IBS e CBS, observado o art. 66 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '410037');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 410038***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '410', '410038', 'Incorporação do bem ao ativo imobilizado pelo fabricante, observado o art. 412 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '410038');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 410039***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '410', '410039', 'Extração de bem mineral, observado o art. 412 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '410039');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 510002***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '510', '510002', 'Operações, sujeitas a diferimento, com insumos agropecuários e aquícolas, observado o art. 138 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'N', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '510002');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550024***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550024', 'Importações e nas aquisições no mercado interno de máquinas, equipamentos e veículos destinados a utilização nas atividades de que trata o inciso III do art. 107 efetuadas para incorporação a seu ativo imobilizado, observado o art. 107 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550024');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550025***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550025', 'Importações e nas aquisições no mercado interno de matérias-primas, produtos intermediários, partes, peças e componentes para utilização na construção, conservação, modernização e reparo de embarcações pré-registradas ou registradas no REB, observado o art. 107 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550025');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550026***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550026', 'Regimes de admissão temporária com suspensão total do pagamento dos tributos durante o período de sua permanência na Zona Franca de Manaus, observado o art. 89 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550026');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550027***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550027', 'Regimes de Aperfeiçoamento (Drawback), observado o art. 90 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550027');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550028***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550028', 'Regimes de Aperfeiçoamento (Admissão temporária), observado o art. 90 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550028');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550029***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550029', 'Zona de Processamento de Exportação, observado os art. 102 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550029');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550030***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550030', 'Regimes de Permanência Temporária para utilização econômica com pagamento proporcional, observado o art. 89 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550030');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 550031***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '550', '550031', 'Regimes de Permanência Temporária de aeronaves, seus componentes e motores, com dispensa de pagamento, observado o art. 89 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OBRIGATORIO' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '550031');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 620007***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '620', '620007', 'Perecimento, deterioração, roubo, furto ou extravio no regime monofásico sem estorno de crédito, observado o art. 47 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '620007');

/***INCLUINDO A CLASSIFICACAO TRIBUTARIA 820010***/
/***IGNORAR_FALHA***/
INSERT INTO `banco_principal`.`classificacao_tributaria_ibscbs` (SITUACAO_TRIBUTARIA_IBSCBS_ID, CODIGO, DESCRICAO, DATA_INICIO_VIGENCIA, NFE, NFCE, TRIBUTACAO_REGULAR)
SELECT '820', '820010', 'Contranota para registro da aquisição de bens e serviços de produtor rural contribuinte, com tributação declarada no documento fiscal do fornecedor, observado o art. 60 da Lei Complementar nº 214, de 2025.', '2026-01-01', 'S', 'N', 'OPCIONAL' FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM (SELECT CODIGO FROM `banco_principal`.`classificacao_tributaria_ibscbs`) x WHERE TRIM(x.CODIGO) = '820010');

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200001***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Serviços de transporte de bens até as zonas de processamento de exportação e bens exportados a partir das zonas de processamento de exportação, observado o art. 103 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200001';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200004***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimento de dispositivos médicos com a especificação das respectivas classificações da NCM/SH previstas no Anexo XII da Lei Complementar nº 214, de 2025, observado o art. 144 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200004';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200005***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimento de dispositivos médicos com a especificação das respectivas classificações da NCM/SH previstas no Anexo IV da Lei Complementar nº 214, de 2025, quando adquiridos por órgãos da administração pública direta, autarquias, fundações públicas e entidades de saúde imunes, observado o art. 144 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200005';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200006***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Situação de emergência de saúde pública reconhecida pelo Poder Legislativo federal, estadual, distrital ou municipal competente, ato conjunto do Ministro da Fazenda e do Comitê Gestor do IBS poderá ser editado, a qualquer momento, para incluir dispositivos não listados no Anexo XII da Lei Complementar nº 214, de 2025, limitada a vigência do benefício ao período e à localidade da emergência de saúde pública, observado o art. 144 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200006';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200009***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimento dos medicamentos registrados na Anvisa, observado o art. 146 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200009';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200012***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Situação de emergência de saúde pública reconhecida pelo Poder Legislativo federal, estadual, distrital ou municipal competente, ato conjunto do Ministro da Fazenda e do Comitê Gestor do IBS poderá ser editado, a qualquer momento, limitada a vigência do benefício ao período e à localidade da emergência de saúde pública, observado o art. 146 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200012';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200015***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Venda de automóveis de passageiros de fabricação nacional de, no mínimo, 4 (quatro) portas, inclusive a de acesso ao bagageiro, quando adquiridos por motoristas profissionais que exerçam, comprovadamente, em automóvel de sua propriedade, atividade de condutor autônomo de passageiros, na condição de titular de autorização, permissão ou concessão do poder público, e que destinem o automóvel à utilização na categoria de aluguel (táxi), observado o disposto no art. 149 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200015';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200032***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimento dos medicamentos registrados na Anvisa ou produzidos por farmácias de manipulação, ressalvados os medicamentos sujeitos à alíquota zero de que trata o art. 146 da Lei Complementar nº 214, de 2025, observado o art. 133 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200032';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 200039***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimento dos bens e serviços listados no Anexo X da Lei Complementar nº 214, de 2025, com a especificação das respectivas classificações da NCM/SH e NBS, nos casos relacionados com produções nacionais artísticas, culturais, de eventos, jornalísticas e audiovisuais, observado o art. 139 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '200039';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 410003***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Doações e amostras grátis que não tenham por objeto bens ou serviços que tenham permitido a apropriação de créditos pelo doador, observado o art. 6º da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '410003';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 410026***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Doações e amostras grátis sem contraprestação em benefício do doador, com anulação de crédito apropriados pelo doador referente ao fornecimento doado, observado o art. 6º da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '410026';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 410035***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimento realizado por nanoempreendedor, observado o art. 26 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '410035';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 510001***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Operações, sujeitas a diferimento, com energia elétrica ou com direitos a ela relacionados, relativas à importação, geração, comercialização, distribuição e transmissão, observado o art. 28 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '510001';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 550006***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Regimes de Permanência Temporária com suspensão total, observado o art. 88 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '550006';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 550007***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Regimes de Aperfeiçoamento (Recof), observado o art. 90 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '550007';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 550014***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Zona de Processamento de Exportação, observado os arts. 99 e 100 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '550014';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 550017***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimentos de embarcações registradas ou pré-registradas no Registro Especial Brasileiro - REB para incorporação ao ativo imobilizado de adquirente sujeito ao regime regular do IBS e da CBS, observado o art. 107 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '550017';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 620001***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Tributação monofásica sobre combustíveis, observados os art. 172 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '620001';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 620003***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Tributação monofásica com responsabilidade de retenção de tributos por terceiros, observado o art. 178 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '620003';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 810001***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Crédito presumido de IBS sobre o valor apurado nos fornecimentos a partir da Zona Franca de Manaus, observado o art. 450 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '810001';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 820001***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Documento com informações de fornecimento de serviços de planos de assistência à saúde elencados no art. 234 da Lei Complementar nº 214, de 2025, mas com tributação realizada por outro meio' WHERE TRIM(CODIGO) = '820001';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 820002***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Documento com informações de fornecimento de serviços de planos de assistência funerária, mas com tributação realizada por outro meio, observado o art. 236 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '820002';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 820003***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Documento com informações de fornecimento de serviços de planos de assistência à saúde de animais domésticos, mas com tributação realizada por outro meio, observado o art. 243 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '820003';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 820004***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Documento com informações de prestação de serviços de concursos de prognósticos, mas com tributação realizada por outro meio, observado o art. 248 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '820004';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 820008***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Documento com informações de fornecimento de serviço continuado, mas com tributação realizada em fatura anterior, observado o art. 10 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '820008';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 820009***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Fornecimentos declarados e tributados em outro documento, observado o art. 60 da Lei Complementar nº 214, de 2025.' WHERE TRIM(CODIGO) = '820009';

/***ATUALIZANDO A DESCRICAO DA CLASSIFICACAO 830001***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET DESCRICAO = 'Documento com exclusão da base de cálculo da CBS e do IBS referente à energia elétrica fornecida pela distribuidora à unidade consumidora, conforme Art. 28, parágrafos 3° e 4°.' WHERE TRIM(CODIGO) = '830001';

/***INDICADORES NFE N E NFCE N NAS CLASSIFICACOES***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET NFE = 'N', NFCE = 'N'
 WHERE TRIM(CODIGO) IN ('000002', '010001', '010002', '011001', '011002', '011003', '011004', '011005', '200001', '200016', '200017', '200018', '200019', '200021', '200025', '200026', '200027', '200028', '200029', '200037', '200040', '200041', '200042', '200044', '200045', '200046', '200048', '200049', '200050', '200051', '200052', '221001', '222001', '400001', '400002', '410010', '410011', '410015', '410018', '410021', '410028', '410032', '410033', '410034', '550002', '820001', '820002', '820003', '820004', '820005', '820006', '820007', '820008', '820009');

/***INDICADORES NFE S E NFCE N NAS CLASSIFICACOES***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET NFE = 'S', NFCE = 'N'
 WHERE TRIM(CODIGO) IN ('000003', '000004', '200005', '200008', '200011', '200015', '200022', '200023', '200024', '200039', '200043', '410002', '410004', '410013', '410016', '410017', '410022', '410023', '410024', '410025', '410027', '410030', '410031', '510001', '515001', '550001', '550003', '550004', '550005', '550006', '550007', '550008', '550009', '550010', '550011', '550012', '550013', '550014', '550015', '550016', '550017', '550018', '550019', '550020', '550021', '550022', '550023', '620001', '620002', '620003', '620004', '620005', '800001', '800002', '810001', '811001', '811002', '811003', '830001');

/***TRIBUTACAO REGULAR OBRIGATORIO NA CLASSIFICACAO 550022***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET TRIBUTACAO_REGULAR = 'OBRIGATORIO' WHERE TRIM(CODIGO) = '550022';

/***TRIBUTACAO REGULAR OBRIGATORIO NA CLASSIFICACAO 550023***/
/***IGNORAR_FALHA***/
UPDATE `banco_principal`.`classificacao_tributaria_ibscbs` SET TRIBUTACAO_REGULAR = 'OBRIGATORIO' WHERE TRIM(CODIGO) = '550023';

