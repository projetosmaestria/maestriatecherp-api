# Integração Wapstore — decisões (23/12/2026)

Levantamento: `levantamento.md`. Sem chamado: "Refatoração: integração Wapstore no SAX Web". As 16 decisões foram aprovadas em
23/12/2026, para implementar sem a documentação da API da loja: o formato é o que o SAX desktop usa.

## Decisões
1. **Tela** Integrações > Wapstore, no molde da Tray: configuração, pedidos e fila.
2. **Quem processa**: por empresa, SAX desktop ou SAX Web; começa no desktop e nunca os dois.
3. **Acesso** cifrado e renovado sozinho. Se a loja recusar, a tela e o sino avisam e nada aparece como enviado.
4. **Pedidos** a cada 5 minutos ou pelo botão, pela fila (`/orders/queue`) ou pela lista. O pedido só sai da fila da loja depois
   de gravado; um com erro não trava os outros.
5. **Situações** (orçamento, pedido, cancelado e final) escolhidas na lista da loja (`/statuses`).
6. **Cancelado na loja**: cancela no SAX só o que não foi separado nem faturado; o restante gera aviso.
7. **Cliente já cadastrado**: só campos vazios são preenchidos; o endereço de entrega fica no pedido.
8. **Recebimento**: forma de pagamento da loja → tipo de recebimento; sem ligação, tipo padrão com aviso. As parcelas seguem a loja.
9. **Ligação faltando** (transportadora, canal, vendedor, cupom ou produto): o pedido espera na lista e a ligação é feita ali.
10. **Estoque e preço** enviados quando mudam, sem a trava de 5 minutos; conferência noturna opcional; reserva por produto continua.
11. **Código do produto**: a tela avisa quando o estoque usa um código diferente do cadastro e mostra quantos divergem. A
    configuração existente não muda sozinha.
12. **Produtos, grades, kits, marcas e categorias** enviados com as correções. Sem categoria principal o produto não vai e a tela
    diz o motivo.
13. **Fotos**: as novas primeiro, as antigas apagadas só depois.
14. **Nota, rastreio, entrega e postagem reversa** com o endereço da API de cada empresa.
15. **Vínculo** em Produtos, Grades e Padronizados > Mais ações > Wapstore, só com a integração ativa (permissões 433 existentes).
16. **Testes** só com o simulador (`demo/wapstore_simulado.js`); loja real travada até a homologação.

Fora desta entrega: CorpEM e o faturamento automático pela Estoca.

## Regras técnicas
- Chaves cifradas (AES-256-GCM) em `CREDENCIAIS_WEB` com `WAPSTORE_CHAVE_CRIPTOGRAFIA` (ou `MARKETPLACE_CHAVE_CRIPTOGRAFIA`). As
  colunas do desktop não são alteradas; sem chave própria da web, valem as dele.
- Sem `WAPSTORE_LIBERADO=S`, só chamadas para a própria máquina. As rotinas agendadas exigem `WAPSTORE_AGENDADO=S` e nunca rodam
  com `SAX_SEM_CRON`.
- "SAX Web" desliga a integração automática do desktop na empresa (`INTEGRACAO_AUTOMATICA_ATIVA = 'N'`).
- Loja que recusa as chaves: as rotinas esperam 30 minutos antes de tentar de novo; as ações do usuário tentam na hora. As
  pendências esperam sem gastar tentativa.
- `VALIDADE_AUTHORIZATION_TOKEN` tem `ON UPDATE CURRENT_TIMESTAMP`: todo `UPDATE` em `integracao_wapstore` regrava o próprio valor.
- Um produto recusado no lote de estoque ou preço não segura os outros: o lote é repetido um a um.
- O código da loja (`WAPSTORE_ID`) fica no cadastro e vale para todas as empresas; reserva e categorias são por empresa.
- Nota: `API_URL_PUBLICA` monta o endereço do PDF e do XML. Sem ela a nota vai só com a chave.

## Limites conhecidos
- Fotos de grade e de variação não apagam as antigas da loja: não há como saber de qual variação são.
- Uma característica por grade nas variações (a escolhida na configuração), como no desktop.
- A reserva vai até 999,99 (tamanho da coluna do desktop).

## A conferir na homologação com a loja
- Se as chaves atuais ainda valem (a loja do cliente em uso recusava o acesso em 23/12/2026).
- Campos que a loja exige no cadastro de produto, grade e kit.
- Se a loja informa a quantidade de parcelas em `pagamento[].quantidadeParcelas`.
- Se o endereço do PDF e do XML da nota é aberto pela loja.
