# Regras por estado: SC (TTD 478) e RS (importação e antecipação) (etapa 4d, entregas 5 e 6)

23/12/2026. Sem chamado: Refatoração. Decisões 14 e 15 de `bloco_k_uf.md`. Código em `services/sped_fiscal/regrasUf.js`.

## Tabela `sped_regra_uf`

- Uma linha por código de ajuste, CFOP e alíquota, com a carga efetiva, o complemento e a vigência (pela data de saída ou entrada).
- `VALOR` diz o que vai no C197: `ICMS_NOTA`, `CREDITO_PRESUMIDO` ou `ICMS_EFETIVO` (ICMS da nota menos o crédito presumido).
- Mudança da legislação: preencher `VIGENCIA_FIM` da linha antiga e incluir a nova, por script. Não há tela.

## TTD 478

Venda pela internet ou telemarketing a consumidor de outro estado (RICMS/SC, Anexo 2, art. 21, XV).

| Operação | Código | Valor | Descrição complementar |
|---|---|---|---|
| Venda, CFOP 6.108 | SC10000066 | crédito presumido | SC850048 (cBenef) |
| | SC24000001 | ICMS da nota | |
| | SC54000001 | crédito presumido | |
| Devolução, CFOP 2.202 | SC50000002 | crédito presumido | SC850048 |
| | SC54000002 | ICMS menos o crédito presumido | |

- Crédito presumido = ICMS da nota menos a carga efetiva sobre a base: 1% na alíquota de 4%, 2% nas de 7% e 12%.
- Uma linha por alíquota. Nota com item fora da regra: uma linha por item com o código dele, como pede a tabela 5.3.
- Liga pela opção `ttd478` da geração, que só aparece em SC e começa pelo parâmetro da empresa `sped_ttd_478` (padrão N).
- Só notas próprias, modelo 55, para participante de outro estado. O item tratado não repete o crédito presumido gravado nele.
- A devolução leva o C110/C113 mesmo sem a opção de documentos referenciados. Venda referenciada sem CFOP 6.108: não estorna e
  avisa. Sem nota referenciada: estorna e avisa.
- Apuração em separado 4 (1900 a 1926), com o código de receita do parâmetro `SPED_REG1926`; sem ele, a geração é bloqueada. O
  saldo credor dela passa para o mês seguinte (`TOTAIS.saldos.subApuracoes`).
- Avisam: crédito presumido sem estorno das entradas (SC010029), alíquota sem regra e nota extemporânea ou complementar.

## Diferenças para o desktop

- O desktop soma todas as alíquotas numa linha, com a alíquota da última, e usa percentuais arredondados (75%, 71,43% e 83,33%).
- O texto do SC10000066 é o mesmo do desktop. O estorno das entradas não existe no desktop nem é calculado aqui.

## Conferência

- demo, empresa 21 (SC, fictícia), 11/2026: conta normal zerada e R$ 48,00 na apuração em separado, igual à conta feita à mão.
- engepad (só leitura), empresa 1 em 07 e 09/2026 e empresa 2 em 09/2026: arquivo idêntico ao de antes. Não há empresa de SC.
- Falta validar no PVA e confirmar com o contador o regime, a forma do estorno das entradas e o CFOP das devoluções.

# Rio Grande do Sul: importação e antecipação (entrega 6)

23/12/2026. Decisões 16 e 17. Tela Contábil e Escrita > SPED > Importação e antecipação (RS), permissão 1068. Código em
`services/contabil/icms_rs/` (tela) e `services/sped_fiscal/icmsRs.js` (arquivo). Tabelas `sped_icms_rs` (um lançamento por
nota e tipo) e `sped_icms_rs_item`.

## Importação

Fontes: IN DRP 45/98, Título I, Capítulo XXXVIII, e quadro-resumo da Receita Estadual (IN RE 096/2022, revisado em 04/2023).

| Quando | Registro | Código |
|---|---|---|
| Mês do desembaraço, nota emitida até o fim do mês | E111 + E113 por mercadoria | RS000009 |
| Mês do desembaraço, nota emitida depois | E111 | RS000019 |
| Mês do pagamento da guia (só "Pago no desembaraço") | E111 + E113 por nota | RS020020, ou RS020220 com nota emitida depois |
| Mês do crédito | E111 + E113 por nota | RS020102, ou RS020002 no sistema especial |
| Nota | C112 com a guia; C197 por item | RS99993007 (desembaraço em mês anterior) ou RS99993008 (no mesmo mês) |
| Nota compensada com saldo credor | mais um C197 | RS99993001, com o número da autorização em VL_OUTROS |

- Mês do crédito sugerido: o da entrada; no sistema especial, o seguinte ao débito ou o da entrada, se for depois. É editável.
- O ICMS da nota lançada sai do C100 e do C190, para o crédito não contar duas vezes (vai só no E111). O valor da operação fica.
- Importação sem lançamento continua como as outras compras e a geração avisa. Também avisam: ICMS mudado depois do lançamento,
  guia ou autorização faltando, nota cancelada, ajuste digitado com o mesmo código e importação com ICMS ST (não calculada).

## Antecipação

Fonte: RICMS/RS, Livro I, art. 46, § 4º. Débito RS001503 no mês da entrada e crédito RS021401 no mês seguinte (editável).

- Entram: CFOP 2 de compra para revenda ou industrialização, sem ST, com diferença de alíquota **acima** de 6 pontos.
- Débito = base da nota × alíquota interna − ICMS da nota. A alíquota começa em 17% e muda por item.

## Diferenças para o desktop

- O desktop lança na antecipação o ICMS destacado na nota, sem calcular a diferença, e não pede guia nem data de pagamento.
- O desktop não gera o C112.

## Conferência

- demo, empresa 22 (RS, fictícia), 11/2026: outros débitos 5.890,00, outros créditos 10.680,00 e saldo credor 10.412,00, iguais à
  conta feita à mão.
- Falta validar no PVA e confirmar com o contador: ICMS da importação fora do C190, mês do crédito e fórmula da antecipação.
