# Integração Tray — decisões (23/12/2026)

Levantamento: `levantamento.md`. Sem chamado: "Refatoração: integração Tray do SAX desktop no SAX Web". As 18 decisões foram
aprovadas em 23/12/2026.

## Decisões
1. **Tela** Integrações > Tray, no molde da Commerceplus: configuração, pedidos e fila.
2. **Quem processa**: por empresa, SAX desktop ou SAX Web; começa no desktop e nunca os dois (um derruba o acesso do outro).
3. **Acesso** cifrado e renovado sozinho; vencido, a tela avisa e pede um novo código de autorização.
4. **Chave do aplicativo da Xkey** no `.env` da API, preenchida pela equipe.
5. **Pedidos** a cada 5 minutos ou pelo botão, sem repetir os do desktop; pedido com erro não trava os outros.
6. **Situações** escolhidas na lista da loja: pedido, orçamento ou não entra. O orçamento vira pedido quando a loja aprova.
7. **Cancelado na loja**: cancela no SAX só o que não foi separado nem faturado; o pedido de compra não é cancelado.
8. **Recebimento**: forma de pagamento da loja → tipo de recebimento; sem ligação, tipo padrão com aviso. As parcelas seguem a
   loja e fecham com o total.
9. **Cliente já cadastrado**: só campos vazios são preenchidos; o endereço de entrega fica no pedido.
10. **Ligação faltando** (transportadora, canal, produto ou código repetido): o pedido espera na lista e a ligação é feita ali.
11. **Kit** dividido nos itens, com frete e desconto rateados até fechar; o estoque do kit é o do item que o limita.
12. **Pedido de compra automático**: um por fornecedor; se falhar, aparece na lista e é tentado de novo, sem duplicar.
13. **Estoque e preço** enviados quando mudam; conferência noturna opcional; saldo fixo e margem continuam valendo.
14. **Produtos, grades, grupos e subgrupos** enviados com as correções; descrição só alterada se a opção estiver ligada.
15. **Fotos** por `POST /products/:id/images`, até 15, reduzidas; FTP opcional; foto com problema só gera aviso.
16. **Nota e rastreio** enviados; opção de marcar o pedido como enviado ao faturar.
17. **Vínculo** em Produtos, Grades e Padronizados > Mais ações > Tray, só com a integração ativa.
18. **Testes** só com o simulador (`demo/tray_simulado.js`); loja real travada até a homologação.

Fora desta entrega: avisos automáticos da Tray (webhooks) e estoque por centro de distribuição.

## Regras técnicas
- Acesso e FTP cifrados (AES-256-GCM) em `CREDENCIAIS_WEB` com `TRAY_CHAVE_CRIPTOGRAFIA` (ou
  `MARKETPLACE_CHAVE_CRIPTOGRAFIA`). As colunas do desktop não são alteradas.
- `TRAY_CONSUMER_KEY` e `TRAY_CONSUMER_SECRET`: chave do aplicativo. Sem elas a tela avisa e nada é chamado.
- Sem `TRAY_LIBERADO=S`, só chamadas para a própria máquina (loja e FTP). As rotinas agendadas exigem `TRAY_AGENDADO=S` e
  nunca rodam com `SAX_SEM_CRON`.
- "SAX Web" desliga a integração automática do desktop na empresa (`INTEGRACAO_AUTOMATICA = 'N'`). O botão manual do desktop
  continua existindo e não deve ser usado.
- A renovação do acesso usa uma trava no banco: duas rotinas ao mesmo tempo não renovam duas vezes.
- Pedido com erro: novas tentativas em 5, 15, 60 e 240 minutos, até 5. A fila segue a mesma regra.
- A ligação feita na lista reprocessa até 20 pedidos que esperavam a mesma. Transportadora e canal valem para todas as
  empresas; o produto, para a empresa do pedido.
- Fotos: sem FTP, pelo endereço público da API (`TRAY_URL_FOTOS` ou `API_URL_PUBLICA`), em `GET /integracao/tray/foto`.
  `tray_foto` guarda o que já foi, para não reenviar.
- Código na loja repetido em outro produto ou kit da mesma empresa: 422 ao gravar o vínculo.

## Limites conhecidos
- O código da Tray em grupo e subgrupo é um só por cadastro: duas lojas não têm categorias diferentes.
- As situações escolhidas ocupam até 100 caracteres (tamanho da coluna do desktop).

## A conferir na homologação com a loja
- Formato da nota fiscal em `POST /orders/:id/invoices`.
- Formato do `PUT` da variação (segue o do desktop, sem invólucro).
- Se a loja lê as fotos pelo endereço público da API ou só pelo FTP.
