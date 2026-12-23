# Integração Commerceplus — decisões (23/12/2026)

Levantamento: `levantamento.md`. Sem chamado: "Refatoração: integração Commerceplus do SAX desktop no SAX Web". As 14
decisões foram aprovadas em 23/12/2026.

## Decisões
1. **Tela** Integrações > Commerceplus, no molde da SIS eCommerce: configuração, pedidos e fila.
2. **Quem processa**: por empresa, SAX desktop ou SAX Web; começa no desktop e nunca os dois juntos.
3. **Acesso**: usuário, senha e FTP cifrados; o que o desktop gravou não é alterado.
4. **Pedidos** a cada 5 minutos, sem repetir os que o desktop já importou; erro num pedido não trava os outros.
5. **Situação**: aprovado → pedido (AI); aguardando pagamento → orçamento (EA), que vira pedido quando a loja aprova.
6. **Recebimento**: instituição de pagamento da loja → tipo de recebimento; sem ligação, tipo padrão com aviso. Nunca 0.
7. **Parcelas**: a quantidade da loja; a soma sempre fecha com o total.
8. **Empresa** da integração, **setor** escolhido na tela e **vendedor** padrão obrigatório.
9. **Cliente já cadastrado**: só campos vazios são preenchidos; o endereço de entrega fica no pedido.
10. **Transportadora ou intermediador sem ligação**: o pedido espera na lista com o motivo e a ligação é feita ali.
11. **Estoque e preço** enviados quando mudam; "Estoque atual" corrigido; conferência noturna opcional.
12. **Produto e fotos**: foto com problema gera aviso sem travar; produto que já existe na loja tem preço e estoque
    atualizados e um aviso de que o cadastro não mudou.
13. **Nota e rastreio** enviados; XML opcional e desligado; cancelado na loja só gera aviso.
14. **Testes** só com o simulador (`demo/commerceplus_simulado.js`); loja real travada até a homologação.

## Regras técnicas
- Acesso cifrado (AES-256-GCM) em `CREDENCIAIS_WEB` com `COMMERCEPLUS_CHAVE_CRIPTOGRAFIA` (ou
  `MARKETPLACE_CHAVE_CRIPTOGRAFIA`); as colunas do desktop só são lidas enquanto a web não grava as suas.
- Sem `COMMERCEPLUS_LIBERADO=S`, só chamadas para a própria máquina (loja e FTP). As rotinas agendadas exigem
  `COMMERCEPLUS_AGENDADO=S` e nunca rodam com `SAX_SEM_CRON`.
- "SAX Web" desliga a integração automática do desktop na empresa (`INTEGRACAO_AUTOMATICA = 'N'`). O botão manual do
  desktop continua existindo e não deve ser usado.
- Pedido do desktop é adotado quando tem `COMMERCEPLUS = 'S'`, o mesmo `ID_INTERNA`, empresa 0 ou a da integração e o
  mesmo CPF/CNPJ.
- Pedido com erro: novas tentativas em 5, 15, 60 e 240 minutos, até 5. A fila segue a mesma regra.
- Cancelados: o pedido importado que some das listas é consultado um a um (até 20 por leitura, a cada 6 horas, 30 dias).
- Tipo de recebimento sem ligação: o "tipo para pagamento por instituição" quando o pedido traz a instituição; senão o
  padrão.
- Instituição de pagamento sem fornecedor com o mesmo CNPJ: o pedido entra sem o intermediador do pagamento, e a tela das
  instituições mostra a falta.
- Transportadora que já tem outro tipo de frete: 409. A ligação feita na lista reprocessa até 20 pedidos que esperavam a
  mesma ligação.
- Estoque e preço vão um SKU por vez, para saber qual a loja recusou.
- Fotos: por FTP; sem FTP, pelo endereço público da API (`COMMERCEPLUS_URL_FOTOS` ou `API_URL_PUBLICA`). Só são apagadas
  do FTP as fotos do próprio SKU, e só quando todas as atuais subiram.
- Preço alterado entra na fila de todas as empresas com a integração ligada; produto alterado pela web, só nas que
  processam pelo SAX Web.

## A conferir na homologação com a loja
- Tamanho da página e retorno da última página de `GET /v1/pedidos`.
- Texto da recusa de SKU já cadastrado em `POST /v1/produtos`.
- Situações aceitas em `PUT /v1/pedidos/:id` e o formato aceito no XML da nota.
- Se a loja lê as fotos pelo endereço público da API ou só pelo FTP.
