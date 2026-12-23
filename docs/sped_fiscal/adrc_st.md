# ADRC-ST: ressarcimento de ICMS ST no Paraná

Arquivo mensal com que o contribuinte do PR comprova o ICMS ST a recuperar. Complementa `ressarcimento_st.md`.
Sem chamado: Refatoração. Entregas 1 (banco e cálculo), 2 (arquivo e validações), 3 (tela, protocolo, SPED e
Bloco H) e 4 (novidade e revisão do post `saxweb-ressarcimento-de-st`) prontas em 22/12/2026.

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

- `ressarcimento_st_entrada`: `QUANTIDADE_DEVOLVIDA`, `NUMERO_ITEM_XML`, `CST_NOTA`, dados da guia (registro 1115)
  e a origem `VALOR_COMPRA`.
- `ressarcimento_st_item`: `QUANTIDADE_DEVOLVIDA`, `ICMS_DESTACADO` e a situação `SEM_ICMS_DESTACADO`.
- `ressarcimento_st_arquivo`: arquivos gerados (texto compactado), com o recibo e o protocolo.

## Arquivo (`adrc_leiaute.js`, `adrc_arquivo.js`, `adrc_validar.js` e `adrc.js`)

Rotas em `/contabil_ressarcimento_st/:id/arquivos`: listar, conferir (não grava), gerar e baixar (.zip).

- Leiaute **110** (manual 1.6): registros 0000, 1000, 1100, 1110, 1115, 1120, 1300, 1310, 1320, 1999, 9000 e 9999. UTF-8, CR e
  LF, sem barra no início nem no fim da linha.
- Só gera com o mês aberto, sem pendência e atualizado. As notas são relidas: se alguma mudou desde a apuração, pede para
  apurar de novo. O total (X04 e X07) tem de ser igual ao apurado.
- CST, CFOP, número do item e destinatário vêm do **XML**; sem ele, do lançamento, com aviso (CFOP 1.403 → 5.403). O
  emitente e a UF dele saem da chave de acesso.
- Alíquota interna (B10): a da última compra usada, mais 2 se houver Fecop. 19,49 vira 19,5 (erro de centavos da nota).
- Devolução que abate dois itens sai numa linha só, porque chave e item não podem se repetir (A99-10).
- 1999 conta também o 0000 e ele mesmo: é o que dizem a regra R02-10 e os exemplos do Apêndice I.
- `adrc_validar.js` relê o texto pronto e aplica as regras da seção 6. Ficam de fora as que dependem dos sistemas da
  Receita (cadastro, situação da NF-e, arquivo já enviado, entrega do Bloco H). Com erro, nada é gravado.
- Gerar de novo troca o arquivo `GERADO` por `SUBSTITUIDO`. Depois de um enviado, só `SUBSTITUTO`.
- Avisos: vendas a consumidor final e ao Simples, transferências, combustíveis (CEST 06), compra sem XML, guia sem dados,
  alíquota fora da lista e arquivo substituto.

**Não testado no portal da Receita.** A regra B14-10 só lista 7, 12, 18, 25 e 29%, e a alíquota geral do PR é 19,5%: testar
primeiro no ambiente de testes do portal.

## Protocolo e fechamento (`adrc.js` `informar`, `index.js` `fechar`)

- `PUT /:id/arquivos/:arquivo`: resposta do portal, só para o arquivo mais novo e com o mês aberto. ENVIADO pede o recibo,
  VALIDADO pede o protocolo; REJEITADO e GERADO (desfaz) não pedem nada. O substituto aceito passa o anterior para
  SUBSTITUIDO; se a resposta for desfeita, o anterior volta a valer.
- No PR o protocolo não é digitado ao fechar: vem do arquivo VALIDADO, que tem de ter o mesmo valor da apuração. Sem ele, só
  fecha com `sem_protocolo: true` (a empresa não vai pedir a recuperação) e o SPED não lança o crédito.
- `PUT /compras/:id/guia`: guia do ST pago pela própria empresa. Não muda o cálculo, mas o arquivo gerado antes dela fica
  marcado como desatualizado. Na tela, a guia fica em "Compras usadas no cálculo".

## No SPED Fiscal

O E111 usa o valor e o protocolo do arquivo aceito. Se o valor for diferente do apurado, a geração é impedida.

**Bloco H** (`services/sped_fiscal/blocoH.js`, opção `inventarioSt`): inventário encerrado da **véspera** do período, com
H005 de motivo 06 e um H030 por item. Entram só os produtos cuja última compra veio com ST. As médias por unidade do H030
(`services/contabil/ressarcimento_st/estoque.js`) usam as compras que cobrem o estoque, da mais nova para a mais antiga.
Sai junto com o inventário comum (motivo 01), se houver. Com crédito de ST e sem a opção escolhida, só avisa.

O código é o **PR020211** (art. 6º do Anexo IX, ativo desde 02/10/2017, só com E111). O PR020210, encerrado em 01/08/2026, e
o PR10000002 são do § 11 do art. 25, outro caso. A venda emitida no mês que saiu no mês seguinte só gera aviso: o débito
dela está no SPED do mês da saída.

## A confirmar com o contador

- As contas das médias do H030: não há orientação publicada do PR, foi seguida a mesma forma do ADRC-ST. A NPF 3/2020
  (art. 6º, § 2º) pede o estoque da véspera sempre que houver pedido de recuperação, inclusive na venda para outros estados.
- Estorno do crédito quando o cliente devolve, em outro mês, uma venda já recuperada.
- Venda emitida em um mês com saída no seguinte: em qual SPED lançar o crédito.

## Fontes (lidas em 22/12/2026)

- Manual do ADRC-ST 1.6, leiaute 110: fazenda.pr.gov.br, documento `2024-04/ManualADRCSTversao16.pdf`.
- NPF 003/2020 consolidada: sefanet.pr.gov.br, documento `103202000003.pdf`.
- Tabela 5.1.1, outros créditos, 08/2026: sped.fazenda.pr.gov.br. Boletim Informativo 022/2026.

## Testes

- `npx jest test/contabil/ressarcimento_st.test.js test/sped_fiscal/ressarcimentoSt`
- `INTEGRACAO_PREFIXO=itadrc npm run test:integracao -- test/integracao/ressarcimento_st`
