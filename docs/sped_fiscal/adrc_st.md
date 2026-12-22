# ADRC-ST: ressarcimento de ICMS ST no Paraná

Arquivo mensal com que o contribuinte do PR comprova o ICMS ST a recuperar. Complementa `ressarcimento_st.md`.
Sem chamado: Refatoração. Entrega 1 (banco e cálculo) pronta em 22/12/2026; faltam 2 (arquivo e validações), 3 (tela,
protocolo, SPED e Bloco H) e 4 (novidade e wiki).

## Decisões (22/12/2026)

1. Começar pela venda para outros estados (registro 1300). Consumidor final (1200), Simples (1500) e art. 119 (1400) depois.
2. Avisar, antes de gerar, quando houver vendas das outras hipóteses: a norma pede todas no mesmo arquivo.
3. Só recuperação em conta gráfica (A12 = 0). O ressarcimento pelo fornecedor exige autorização do Fisco e fica fora.
4. O cálculo do PR segue as contas do arquivo; RS e SC não mudam.
5. Compra sem a base da retenção: alíquota interna sobre o valor da compra só com a confirmação do usuário, com a origem
   `VALOR_COMPRA`.
6. CEST do produto; sem ele, o do NCM quando for único; senão, pendência.
7. Fluxo: apurar, gerar, enviar no portal, informar o protocolo e fechar. O SPED usa o valor do arquivo com protocolo.
8. Arquivo substituto permitido, com alerta: o validador recusa se a recuperação já foi pedida (A07-40).
9. Bloco H com o motivo 06 e o H030.
10. Fora, com aviso: combustíveis, centro de distribuição e compras por transferência entre filiais.
11. Permissão 1066: Apurar gera o arquivo, Fechar informa o protocolo.
12. As regras do manual são conferidas antes do envio.

## Cálculo (`services/contabil/ressarcimento_st/regras_pr.js`)

- **Vendas**: outra UF, pelo mês da **emissão** (regra I02-10). Venda sem ICMS destacado não dá direito
  (`SEM_ICMS_DESTACADO`, NPF art. 10, IV) e não segura o fechamento; 6.109 e 6.110 (Zona Franca) entram mesmo assim.
- **Compras**: todas as do mês e, se não cobrirem as vendas **declaradas**, as de cada mês anterior. As demais saídas do
  produto não contam (manual, registro 1110).
- **Devoluções**: só as do mesmo mês do item abatem compra e venda (NPF art. 9º, § 2º). A nota de origem é procurada no
  item (`CODIGO_NF_REFERENCIADA`), no cabeçalho (`NF_DEVOLVIDA`) e em `fatur_refer`, nesta ordem. Sem origem, de outro mês
  ou de venda já recuperada: só aviso.
- **Arredondamento**: quantidade com 3 casas e valores com 2, inclusive a base média (D04) e o imposto médio (D06) por
  unidade. É de propósito: 1.000 × 1,234 dá 1.230,00, que é o que o validador recalcula.
- **Fecop**: 2% da base média × quantidade (H07), só se alguma compra usada tiver FCP. Fica em `VALOR_FCP_ST`, fora do total.
- **Total do produto** = H04 − H07 (H06). Itens e compras recebem a parte proporcional, só para conferência. A soma dos
  produtos é o campo X04 do registro 9000, que vai no E111.
- Mês fechado antes desta regra não é recalculado.

## Banco (`scripts_banco/script_adrc_st.sql`)

- `ressarcimento_st_entrada`: `QUANTIDADE_DEVOLVIDA`, `NUMERO_ITEM_XML`, `CST_NOTA`, dados da guia (registro 1115,
  preenchidos na entrega 3) e a origem `VALOR_COMPRA`.
- `ressarcimento_st_item`: `QUANTIDADE_DEVOLVIDA`, `ICMS_DESTACADO` e a situação `SEM_ICMS_DESTACADO`.
- `ressarcimento_st_arquivo`: arquivos gerados, recibo e protocolo (usada a partir da entrega 2).

## No SPED Fiscal

O código é o **PR020211** (art. 6º do Anexo IX, ativo desde 02/10/2017, só com E111). O PR020210, encerrado em 01/08/2026, e
o PR10000002 são do § 11 do art. 25, outro caso. A venda emitida no mês que saiu no mês seguinte só gera aviso: o débito
dela está no SPED do mês da saída.

## A confirmar com o contador

- O Bloco H do mês anterior é exigido quando só há venda para outros estados? A regra A04-20 não distingue; o SAC fala
  apenas em consumidor final.
- Estorno do crédito quando o cliente devolve, em outro mês, uma venda já recuperada.
- Venda emitida em um mês com saída no seguinte: em qual SPED lançar o crédito.

## Fontes (lidas em 22/12/2026)

- Manual do ADRC-ST 1.6, leiaute 110: fazenda.pr.gov.br, documento `2024-04/ManualADRCSTversao16.pdf`.
- NPF 003/2020 consolidada: sefanet.pr.gov.br, documento `103202000003.pdf`.
- Tabela 5.1.1, outros créditos, 08/2026: sped.fazenda.pr.gov.br. Boletim Informativo 022/2026.

## Testes

- `npx jest test/contabil/ressarcimento_st.test.js test/sped_fiscal/ressarcimentoSt`
- `INTEGRACAO_PREFIXO=itadrc npm run test:integracao -- test/integracao/ressarcimento_st`
