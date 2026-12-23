# Regras por estado e TTD 478 de Santa Catarina (etapa 4d, entrega 5)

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
