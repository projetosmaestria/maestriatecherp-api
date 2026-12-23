# Bloco K, 1400, 1100, FCP e regras de SC e RS (etapas 4c e 4d)

Levantamento e decisões de 22/12/2026. Fontes: Guia Prático 3.2.4, tabelas 5.x de SC (guia v2.0 e tabela 5.3 de
29/05/2026), Perguntas Frequentes 7.1, tabela 5.1.1 do RS (cópia em site de terceiros), Ajuste SINIEF 02/09 e o fonte do
desktop. Sem chamado: Refatoração.

## Decisões aprovadas

1. **FCP no C190**: somar o FCP ao ICMS e gerar o C191. O estorno para recolher à parte fica nos ajustes da apuração.
2. Leiaute do bloco K por empresa: não gera, só saldos, simplificado ou completo, com sugestão pelo CNAE.
3. Origem do saldo: estoque na data final com todos os movimentos, ou inventário encerrado na mesma data.
4. Saldo guardado em tabela nova por empresa, mês e produto, conferido antes e sem mudar depois de transmitido.
5. Saldo negativo não vai no arquivo e aparece na validação.
6. Estoque de terceiros incluído, com o participante, a partir de `mvto_saldos`.
7. Campo opcional "Tipo no SPED" no produto; "Máquina/ferramenta" (TIPO 11) fora do bloco K.
8. K230/K235 com a quantidade e a data da entrada real (`mvto_produtos` TIPO 'P'); ordem sem entrada ou consumo vira aviso.
9. Fazer K220 e K280; K210, K250 a K275 e K290 a K302 só quando houver cliente.
10. 1400 informado na tela (item, município e valor).
11. 1100 (exportação) com os dados da DU-E informados na tela.
12. C180 a C186, 1250 e D101 fora até um cliente precisar.
13. Conta de energia com COD_CONS e TP_LIGACAO; notas de crédito e débito de 2027 (COD_SIT 09/10) em tarefa própria.
14. SC e RS: tabela de regras por estado (código, CFOP, percentual e vigência).
15. TTD 478: uma linha por alíquota, pela carga efetiva (1% na de 4%, 2% nas de 7% e 12%), com aviso do estorno das entradas.
16. Importação no RS: informar a guia e a data de pagamento; RS020020 só se pago no mês.
17. Antecipação no RS: tela própria por empresa e mês, débito pela diferença de alíquota e crédito RS021401.
18. Conta gráfica: exportação em planilha na tela de ressarcimento de ST.

## Entregas

| # | Conteúdo | Situação |
|---|---|---|
| 1 | FCP no C100, C170 e C190 e registro C191 | Implementada em 22/12/2026 (ramo `tarefa/sped-fcp-c191`; regras em `motor.md`) |
| 2 | Bloco K com saldos | API implementada em 22/12/2026 (ramo `tarefa/sped-bloco-k`; regras em `bloco_k.md`). O Ajuste SINIEF 31/24 só prorrogou prazo no RS |
| 3 | Produção no bloco K | Implementada em 23/12/2026 (ramo `tarefa/sped-bloco-k-producao`; regras em `bloco_k.md`) |
| 4 | 1400, 1100 e conta de energia | Implementada em 23/12/2026 (ramo `tarefa/sped-1400-1100-energia`; regras em `bloco_1.md`) |
| 5 | SC | Implementada em 23/12/2026 (ramo `tarefa/sped-regras-sc`; regras em `regras_uf.md`) |
| 6 | RS e conta gráfica | Implementada em 23/12/2026 (ramo `tarefa/sped-regras-rs`; regras em `regras_uf.md`; planilha em `ressarcimento_st.md`) |

## Achados do bloco K

- O desktop soma no K200 só as notas (movimentos TIPO 'F') dos produtos TIPO 1, 7 e 8; `BuscarEstoqueAnterior` compara o
  mês com o ano e nunca acha o saldo anterior; a quantidade sai na unidade de entrada, e o 0200 usa a base; o K230 usa a
  data de PREVISAO; o K280 erra a data do mês anterior em janeiro.
- K200 e K280 aceitam TIPO_ITEM 00 a 06 e 10; K230 só 03 e 04; IND_EST 1 e 2 exigem COD_PART; o Simples é dispensado.
- Ajuste SINIEF 02/09, cláusula terceira, § 7º, leiaute completo por divisão do CNAE: 11, 12 e 291 a 293 (2019), 27 e 30
  (2020), 23, 294 e 295 (2023), 13 a 18, 22, 26, 28, 31 e 32 (2024), 10, 19, 20, 21, 24 e 25 (2025). Demais 10 a 32,
  equiparados e atacadistas 462 a 469: só saldos. § 13: simplificado. § 14: a UF pode dispensar atacadista menor.
- `sped_efd.k200` não tem IND_EST nem participante: usar tabelas novas, sem mudar as do desktop.

## Achados de SC

- SC10000066 (benefício 478, com o cBenef da tabela 5.2 na descrição), SC24000001 (estorno do débito, sub-apuração 4),
  SC54000001, devoluções SC50000002 e SC54000002, estorno das entradas SC50000005 na saída ou SC010029 proporcional.
- `bloco1.js` já gera 1900 a 1926 a partir dos C197 de 4º caractere 3 a 8.

## Achados do RS

- RS000009 débito da importação, RS020102 crédito, RS020020 pagamento no mês, RS001503 antecipação, RS021401 crédito da
  antecipação (desde 06/2023), RS031407 estorno do FCP somado no C190. RS99993007 e RS99993008 foram confirmados no
  quadro-resumo da importação (IN RE 096/2022); RS99993005 e RS99993006, da antecipação, não são gerados.

## Perguntas ao contador

- PR, SC e RS exigem o C191 e o 1400?
- Na alíquota do C170 e do C190 (ALIQ_ICMS), o percentual do FCP entra?
- Na conta de energia (C590) o FCP também soma no ICMS? O Guia só diz isso no C190.
- No RS, o crédito da antecipação sai mesmo no mês seguinte? O ICMS da importação fica só no E111, fora do C190?
- Em SC, o estorno das entradas é por nota ou proporcional?
