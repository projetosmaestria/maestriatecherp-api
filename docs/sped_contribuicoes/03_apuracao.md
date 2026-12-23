# SPED PIS/COFINS na API: apuração, blocos F, M e 1 (etapa 5, entrega 2)

Decisões em `01_levantamento.md`; documentos e bloco 0 em `02_motor.md`. Com esta entrega o motor monta o arquivo inteiro
(`completo: true`). Ainda não há rota nem tela: são da entrega 3, com a conferência no validador da Receita (PVA).

## Módulos (`services/sped_contribuicoes/`)

| Arquivo | O que faz |
|---|---|
| `informados.js` | Lê as contas, os lançamentos do mês, as naturezas da receita e o saldo dos créditos |
| `cadastro.js` | Grava tudo isso, com validação, filiais liberadas e log de alterações; `fecharSaldos` grava o saldo do mês do arquivo |
| `blocoF.js` | F010, F100, F120, F130, F600 e F700 a partir dos lançamentos |
| `apuracao.js` | Blocos M e 1 a partir dos registros A170, C170, C175, C501/C505, D101/D105, D501/D505 e F (sem banco) |
| `tabelas.js` | Códigos da Receita usados nos lançamentos e na apuração |

## Tabelas (`scripts_banco/script_sped_contrib_apuracao.sql`, banco principal)

Chave pela **raiz do CNPJ**, porque o arquivo é um só para todas as filiais. Sem chave estrangeira: a API confere os códigos.

| Tabela | Conteúdo |
|---|---|
| `sped_contrib_conta` | Conta contábil por tipo (receitas; compras e despesas) e CFOP; CFOP vazio é a geral. A do CFOP vale antes |
| `sped_contrib_lancamento` | O que é digitado, um tipo por registro do arquivo; `COMPETENCIA_FIM` repete todo mês |
| `sped_contrib_natureza_receita` | Natureza das receitas com CST 04, 06, 07, 08 e 09, por CST e NCM (inteiro ou o começo; vale o mais longo) |
| `sped_contrib_credito` | Saldo dos créditos por mês de origem, um retrato por mês de arquivo |

## Créditos (M100, M105, M110; M500, M505, M510)

- Código do crédito = grupo (1 tributada, 2 não tributada, 3 exportação), pelo CST, + origem: 01 básica, 02 alíquota
  diferenciada (com aviso), 07 presumido (CST 60 a 66, com aviso) e 08 importação.
- CST comum (53 a 56, 63 a 66): rateio pela receita bruta do 0111; a última parte leva o resíduo. Na apropriação direta, bloqueia.
- Empresa com os dois regimes: a parte da receita cumulativa sai da base (`VL_BC_PIS_CUM`).
- C170 com CFOP fora da tabela da Receita não gera crédito, como no validador.
- Devolução de compra: ajuste de redução, código 06 (estorno), no tipo de crédito da compra; se faltar crédito no mês, a
  diferença é somada à contribuição (M220), com aviso. Devolução sem o imposto na nota só avisa.

## Contribuição (M200, M205, M210, M215, M220 e os da COFINS)

- Leiaute do M210 de 2019 (16 campos). CST 01: 01 ou 51; CST 02: 02 ou 52; CST 05: 31 ou 32.
- Devolução de venda no presumido: reduz a **base** (M215, código 02), como o Guia manda preferir desde 2019. O que passar da
  receita do mês não é aproveitado, com aviso.
- Ordem do abatimento: créditos de meses anteriores (o mais antigo primeiro), créditos do mês (tributada, não tributada,
  exportação), retenções e deduções.
- Código de receita: PIS 6912-01 e 8109-02; COFINS 5856-01 e 2172-01 (não cumulativo e cumulativo), os mesmos do desktop.

## Receitas sem tributação (M400, M410; M800, M810)

Por CST e conta, abertas pela natureza. A falta da natureza bloqueia, e `resumo.naturezasFaltando` lista o CST, o NCM e o valor.

## Saldo de créditos (1100, 1500) e de retenções (1300, 1700)

- `motor.gerar` devolve `saldos`; a geração (entrega 3) grava com `fecharSaldos`. O mês seguinte parte do retrato do mês
  anterior: se ele não existir, bloqueia; se não houver saldo nenhum, avisa para informar o saldo inicial.
- Gerar de novo um mês troca o retrato dele e devolve em `regerar` o primeiro mês posterior, que partiu do saldo antigo.
- Ressarcimento e compensação são lançamentos (`USO_CREDITO`), saem antes do desconto e só valem para os códigos que o Guia aceita.
- **Retenção que sobra** sai no 1300/1700, mas não passa sozinha para o mês seguinte (aviso).

## Fora

F150 (estoque de abertura, entrega 4), F200, F500 a F560 (caixa), F800, 1101 (crédito extemporâneo), detalhes opcionais M115 e
M225, contribuição diferida e CST 03 (por unidade de medida).

## Conferência

- `npx jest test/sped_contribuicoes` (52 testes; `apuracao.test.js` tem as contas).
- Base de testes, julho a setembro de 2026 em sequência: um conferidor à parte releu os arquivos e refez M100/M105, M200, M210,
  M205, 1100 e 1500 a partir dos documentos, sem diferença.
- **A confirmar no PVA** (entrega 3): CST 05 com alíquota zero no M210 e as linhas do 1100 do próprio mês.
