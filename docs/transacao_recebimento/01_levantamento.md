# Transação com recebimentos (TFRM_ConsultaTransacaoContaPagarComContaReceber)

Desktop:

- `FINANCEIRO/forms_consulta/u_consultaTransacaoPagamentoComRecebimento.pas` / `.dfm`: menu Financeiro >
  Transação de pagamentos com recebimentos (`MenuTransacaoPagamentosRecebimentosClick` do `u_menufinanceiro`). Sem
  conferência de permissão.
- `FINANCEIRO/forms_cadastro/u_CadastroTransacaoPagamentoComRecebimento.pas` / `.dfm` (cadastro);
- `FINANCEIRO/data_module/u_dm_transacao_pagamento_recebimento.pas` / `.dfm` (SQL).

SAX Web: Financeiro > Pagamentos > Transação com recebimentos (`financial/payment_receipt_transactions`).

- API: `/transacao_recebimento` (listagem, opções, títulos em aberto, detalhe, prévia, inclusão, alteração,
  exclusão, efetivação e estorno);
- código: `controllers/financeiro/transacao_recebimento.js` (permissões, auditoria e logs),
  `services/financeiro/transacao_recebimento.js` (consulta, cadastro e orquestração da efetivação e do estorno numa
  transação de banco com a trava do COD_BAIXA) e `services/financeiro/baixa/transacao_titulos.js` (baixa e estorno
  dos títulos, dentro do serviço único de baixa);
- `services/financeiro/baixa/titulo.js`: `juntarParcial` passou a aceitar `{ tipo: 'R' }` (antes só a pagar);
- testes: `test/financeiro/transacao_recebimento.test.js`.

## Tabelas (banco financeiro)

- `transacao_pgto`: ID, DESCRICAO, DATA_CADASTRO, DATA_BAIXA, CLIENTE_ID, FORNECEDOR_ID, CODIGO_BAIXA_CONTA,
  CODIGO_BAIXA_CAIXA (efetuada = um dos dois gravado), CONTA_RECEBER_GERADO_ID, CONTA_PAGAR_GERADO_ID,
  SALDO_CREDITO_CLIENTE, SALDO_CREDITO_FORNECEDOR (o desktop grava 0: o uso de crédito está comentado);
- `recebimento_transacao_pgto` (TRANSACAO_PGTO_ID, RECEBIMENTO_ID → ct_receb) e `pagamento_transacao_pgto`
  (TRANSACAO_PGTO_ID, PAGAMENTO_ID → ct_pagar), com chave estrangeira e índice nas duas colunas.

Uso em 18/12/2026 (servidor de bases dos clientes): 121 bases têm as tabelas, 9 usam; a maior tem 1.400 transações (1.398 efetuadas).

## O que o desktop faz

Consulta: grid das transações (cliente, fornecedor, datas, códigos de baixa e títulos gerados), linha vermelha quando
há título gerado, e embaixo os títulos a pagar e a receber da transação, com os totais e a diferença
(receber − pagar). Botões Novo, Alterar (recusa efetuada), Excluir (recusa efetuada: estorne antes), Efetuar e Estornar.

Cadastro: descrição, data da baixa (hoje), cliente e fornecedor; F2 carrega os títulos em aberto de cada um
(receber: `VALOR_PAGO = 0`, fora de inadimplência, caução e cartório; pagar: não pago, `DESCONTO <> VALOR`, sem
data de pagamento, fora de inadimplência), mais os já ligados à transação; marcar/desmarcar/inverter; totais e
diferença. Gravar exige pelo menos um título de cada lado e regrava os vínculos (apaga e insere).

Efetuar (`btnEfetuarClick`), numa transação:

1. caixa aberto do usuário ou, sem caixa, a conta escolhida numa janela;
2. um COD_BAIXA (`getProximoCodigoBaixa`) para tudo;
3. compensado = menor dos dois totais; em cada lado, títulos em ordem crescente de VALOR baixados até o compensado
   (`data_pgto = DATA_BAIXA`, `VALOR_PAGO`, `COD_CAIXA`, `PROVISAO = 'N'`); o título que passa do compensado é baixado
   pelo que cabe e tem o **VALOR trocado pelo pago**; os seguintes não entram;
4. cada baixa vira um lançamento: caixa (`Lanca_Caixa` em dinheiro + `caixas_mvtos`) ou conta (`Lanca_Conta` com
   plano 0, centro 0 e **data do dia** + `contas_mvtos`);
5. a diferença abre a janela de cadastro de contas a receber/pagar (documento + "A", histórico "Transação
   (pagamento x recebimento) cód: X ref.valor diferença") → CONTA_RECEBER_GERADO_ID / CONTA_PAGAR_GERADO_ID;
6. grava o COD_BAIXA no cabeçalho e tira da transação os títulos que não entraram (`ConferirUtilizacaoContas`);
7. pendências de integração Mercos/Onvio e mensagem de WhatsApp da baixa; Log '5'.

Estornar (`btnEstornarClick`): recusa se o título gerado já foi baixado; apaga os lançamentos pelo COD_BAIXA (sem olhar
conciliação), estorna cada título, apaga o título gerado, recalcula os saldos e limpa os campos.

### Problemas do desktop (corrigidos na web)

1. **Valor perdido na baixa parcial**: o título parcial fica com o VALOR = pago e o restante vai para um título à parte;
   no estorno o título gerado é apagado e o original continua com o valor reduzido. Na web a baixa parcial divide o
   título (`dividirParcial`: o original fica com o pago, `PARCIAL = 'S'`, e o restante vira um título em aberto com os
   mesmos dados e o vencimento escolhido); o estorno devolve o restante ao original (`juntarParcial`).
2. **Lançamento na conta com plano 0 e data do dia**: na web vai com o plano financeiro e o centro de custo do título
   (e o rateio do título) e na data da baixa.
3. **Estorno sem conferências**: apagava os lançamentos mesmo conciliados ou de caixa encerrado. Na web cada título
   passa pelo estorno comum do serviço de baixa (recusa conciliado e caixa encerrado).
4. **`VerificarSeSelecionado` sem resultado inicial** (lixo de memória quando o título não está em outra transação): na
   web a consulta dos títulos em aberto já tira os que estão em outra transação, e a gravação confere de novo (422).
5. **Linha vermelha só com título gerado**: efetuada sem diferença parecia pendente. Na web a situação é um selo.
6. **Sem permissão**: na web a tela pede 102.08 e 115.07 (baixar recebimentos e pagamentos) e o estorno 102.09 e
   115.08; valem as empresas liberadas (transação com título de outra empresa não aparece) e a lista de fornecedores
   do colaborador.
7. **Valor sem desconto/juros**: o desktop baixava pelo VALOR. Na web vale o devido gravado no título (valor − desconto
   + juros + multa + acréscimo), como a baixa parcial comum.

### Diferenças que ficaram

- O título com o restante mantém o documento do original (como toda baixa parcial do SAX Web), sem o "A".
- Transação efetuada no desktop com título de diferença à parte não é estornada pela web (409): o par título
  original/restante não existe; o estorno dela continua no desktop.
- Títulos rateados (a receber) ou com comissão não aceitam a baixa parcial na web (regra do `dividirParcial`): a
  efetivação responde 409 com a mensagem e nada é gravado.
- Pendências de integração Mercos/Onvio e a mensagem de WhatsApp da baixa não são geradas (como a baixa comum do SAX Web).

## Regras da web

- Listagem: situação (TODAS, PENDENTES, EFETUADAS), período por cadastro ou baixa, cliente, fornecedor e texto
  (código ou descrição); totais pelo valor devido dos títulos ligados.
- Títulos em aberto: os do desktop, sem os agrupados e os que já estão em outra transação; até 300 por lado.
- Gravação: descrição (até 200), data da baixa, cliente, fornecedor e pelo menos um título de cada lado, cada um da
  pessoa informada, em aberto (ou já desta transação), fora de outra transação e de empresa liberada (422 com a lista).
- Efetivação (trava do COD_BAIXA + uma transação): os títulos são lidos com FOR UPDATE e conferidos de novo (baixado,
  pessoa, alçada do pagar, venda no cartão); lança no caixa aberto (dinheiro) ou na conta liberada ao usuário; regrava
  os saldos da sessão do caixa.
- Auditoria: inclusão, alteração, exclusão, efetivação e estorno no log de auditoria; no log do desktop, as linhas de
  baixa/estorno de cada título e da transação, como o desktop.
