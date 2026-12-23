# SPED Fiscal (EFD ICMS/IPI) no SAX Web

Migração de Contábil > **Gerar SPED Fiscal** do desktop (`CONTABIL/GerarSpedFiscal.pas`, 10,7 mil linhas, componente
ACBrSpedFiscal) para a API e o SAX Web. Sem chamado: Refatoração (migração). Levantamento e decisões de 12/12/2026.

## Como o desktop gera

- Lê só o **espelho fiscal** (`cad_nf_espelho`, `mvto_produtos_espelho`, `mvto_tributos_espelho`,
  `mvto_servicos_espelho`, `cad_cte_espelho`): "Sincronizar notas" (`SincronizarNotas.pas`) copia as notas do período
  e o contador confere e corrige em "Auditar notas", "Recalcular notas" e "Alterar tributos do espelho".
- Duas fases: `GerarArquivosNoBanco` grava intermediárias no banco `${DB_PREFIX}_sped_efd` (`spdfc100`, `spdfc170`,
  `spdfc190`, `spdf0150`, `spdfc197`...), depois os blocos 0, B, C, D, E, G, H, K, 1 e 9 montam o TXT pelo ACBr.
- Histórico e opções de cada arquivo em `principal.cad_sped` (`TIPO_ARQUIVO = 'F'`). Permissões 383 (Sped Fiscal e
  Sped Pis/Cofins) e 692 (Créditos de ICMS, ICMS ST e IPI).
- Base de testes (engepad, PR): 147 arquivos, o último de set/2026; espelho de jul a set/2026; blocos K e G nunca
  usados.

## Achados frente à legislação

| # | Achado | Situação |
|---|---|---|
| 1 | Leiaute **021** obrigatório a partir de 01/01/2027 (Ato COTEPE/ICMS 69/2026, NT 2026.001, Guia Prático 3.2.3/3.2.4); o desktop parava no 020 | Corrigido no desktop (etapa 0) |
| 2 | CNPJ alfanumérico: o 0150 fazia `Format('%.14d', StrToInt64(SoNumero(...)))` | Corrigido no desktop (etapa 0) |
| 3 | `IND_BENEFICIO` (C197, D197, E111, E220, 1921) — obrigatório no E111/E220/1921 e no C197/D197 quando o 3º caractere do código do ajuste não é "9" | Etapa 0: tabela `sped_ajuste_beneficio` (padrão 0) |
| 4 | K010: o ACBr gera sozinho, mas sempre "0 – simplificado"; o desktop gera K235 (só no leiaute completo) ou só K200/K280 (restrito aos saldos) | Corrigido no desktop: 1 com K230/K235, 2 sem |
| 5 | `IND_VA = S` no 1010 sem nenhum registro 1400 (o validador recusa) | Etapa 0: indicador sempre N e opção desabilitada; o 1400 informado na tela é da entrega 4 da etapa 4c (`bloco_1.md`) |
| 6 | 1601 (recebimentos por meio eletrônico) não é gerado; depende da UF | Fora do escopo (decisão 12 do `ciap.md`, 22/12/2026) |
| 7 | CBS, IBS e IS: em 2026 fora do VL_DOC e do VL_OPR; em 2027 entram no total do documento | Conferir no motor da API (etapa 2) |
| 8 | Código de situação 09/10 (nota de crédito de redução de valores, Exceção 12 do C100) | Quando o SAX emitir/receber nota de crédito |
| 9 | Livro fiscal e Apuração do ICMS do SAX Web liam `cad_nf`; o SPED lê o espelho | Decisão 2 |

## Decisões (12/12/2026)

1. Corrigir o desktop para 2027 antes da migração (etapa 0).
2. Livro fiscal: busca do espelho por padrão, com opção na tela de buscar das notas (`cad_nf`). Apuração do ICMS e
   SPED: só do espelho.
3. Motor na API com o leiaute de cada versão (020, 021...) descrito numa tabela de registros e campos (tipo, tamanho,
   obrigatoriedade, valores válidos); o 9900 e os totais de encerramento saem sozinhos.
4. Regras por UF: só para as UFs dos clientes atuais (PR, SC e RS). O registro 1601 saiu do escopo em 22/12/2026.
5. Sem chamado: `Sem chamado: Refatoração: migração do Gerar SPED Fiscal para o SAX Web`.
6. `IND_BENEFICIO`: "0 – Não compõe o cálculo" como padrão e a tabela `sped_ajuste_beneficio` para trocar por código de
   ajuste. Códigos fixos no desktop hoje: PR020211 (recuperação de ICMS ST), RS000009, RS020102, RS020020, RS001503 e o
   crédito presumido de SC (TTD 478) no C197 — o contador confirma o indicador de cada um (o do TTD 478 provavelmente não
   é 0, por ser benefício concedido sob condição).

## Etapas

| Etapa | Conteúdo | Situação |
|---|---|---|
| 0 | Desktop para 2027: leiaute 021, CNPJ alfanumérico, IND_BENEFICIO, K010, 1400; script 4.4.0.9 | Ramo `tarefa/sped-fiscal-2027` (newsax e api). **Exige o ACBr atualizado** (SVN trunk2 de 07/12/2026 ou posterior: `vlVersao120`, `TACBrIndBeneficio`) na máquina de compilação |
| 1 | Espelho no SAX Web (sincronizar, auditar, recalcular, alterar tributos); Livro fiscal com a opção espelho/notas; Apuração do ICMS no espelho | Enviada em 12/12/2026 (ver `espelho_fiscal.md`) |
| 2 | Motor na API (blocos 0, C, D, E, H, 1, 9), validação prévia, geração em segundo plano com o sino; teste dourado contra o desktop (engepad jul–set/2026) e o PVA | Concluída na API em 12/12/2026 (rotas `/contabil_sped_fiscal`, ver `motor.md`); falta rodar o teste dourado com os TXT reais e validar no PVA |
| 3 | Tela "Gerar SPED Fiscal" no padrão (arquivos por período, opções, inconsistências, download, histórico) e cadastro do indicador de benefício | API e desktop em 13/12/2026 (ramo `tarefa/sped-fiscal-tela`: listagem das gerações no padrão, opções da tela, 383.03 Marcar como transmitida, cadastros `/contabil_sped_creditos` e `/contabil_sped_beneficio`, dados do demo; ver `tela.md`); falta o front |
| 4a | CIAP e bloco G | Implementada em 22/12/2026 (ramo `tarefa/ciap`, ver `ciap.md`); falta validar no PVA |
| 4b | Ressarcimento de ST: apuração, tela e C176/E111 no arquivo | Entregas 1 a 3 implementadas em 22/12/2026 (ver `ressarcimento_st.md`); falta validar no PVA e a wiki |
| 4c–4d | Bloco K, 1400, 1100, C191 e regras de SC e RS | 18 decisões e 6 entregas em `bloco_k_uf.md` (22/12/2026); entrega 1 (FCP e C191) implementada no ramo `tarefa/sped-fcp-c191`; falta validar no PVA |
| 5 | SPED PIS/COFINS (`SpedPisCofins.pas`), levantamento próprio | Pendente |

## Referências

- NT 2026.001 v1.0: https://www.confaz.fazenda.gov.br/legislacao/arquivo-manuais/a05___nt_2026-001_v1-0___anexo_iv.pdf
- Guia Prático 3.2.4: https://www.gov.br/sped/pt-br/assuntos/escrituracoes-digitais/efd-icms-ipi/manuais-e-documentos-tecnicos/guia-pratico-efd-versao-3-2-4.pdf/@@display-file/file
- ACBr (fonte oficial, SVN): https://svn.code.sf.net/p/acbr/code/trunk2/Fontes/ACBrTXT/ACBrSPED/ACBrSPEDFiscal/
  (o espelho do GitHub `frones/ACBr` parou em ago/2025 e não tem o leiaute 021).
