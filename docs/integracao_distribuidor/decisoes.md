# Integração API Distribuidor — decisões (23/12/2026)

Levantamento: `levantamento.md`. Sem chamado: "Refatoração: integração API Distribuidor do SAX desktop no SAX Web". As 15
decisões foram aprovadas em 23/12/2026.

## Decisões
1. **Tela** Integrações > API Distribuidor, no molde da Commerceplus: configuração, pedidos, fila e log.
2. **Quem processa**: por empresa, SAX desktop ou SAX Web; começa no desktop. A tela e a wiki avisam para não usar o botão
   do desktop depois da troca.
3. **Acesso** (usuário, senha, identificador e token) cifrado; o token vencido é renovado sozinho.
4. **Leitura** a cada 5 minutos, relendo os últimos 3 dias; os que o desktop já importou não entram de novo e o erro em um
   pedido não trava os outros.
5. **Pedido já importado** nunca é regravado sozinho. Se mudar no distribuidor, a lista avisa e oferece "Atualizar com os
   dados do distribuidor".
6. **Situação**: orçamento ou pedido, conforme a configuração. Cancelado no distribuidor só gera aviso.
7. **Itens** de todos os grupos, inclusive novos. Produto não encontrado deixa o pedido esperando, com o motivo.
8. **Integrador** vira fornecedor e projeto, procurado pelo CNPJ. A comissão entra como o produto configurado.
9. **Vendedor** pelo e-mail; sem ele, ou com e-mail repetido, vendedor padrão (obrigatório) com aviso.
10. **Pagamento**: ligação da forma do distribuidor com a do SAX; sem ligação, a de mesmo código. As parcelas fecham com o total.
11. **Total** diferente do informado pelo distribuidor: o pedido entra com aviso.
12. **Cliente já cadastrado**: só campos vazios são preenchidos; a entrega fica no pedido. O setor é escolhido na tela.
13. **Produtos**: envio começa desligado; ligado, usa a tabela de preços e o estoque real dos setores escolhidos.
14. **Permissão** 1069, sem liberar para ninguém; entra também na árvore do desktop.
15. **Testes** só com o simulador (`demo/distribuidor_simulado.js`); API real travada até a homologação.

## Regras técnicas
- Acesso cifrado (AES-256-GCM) em `CREDENCIAIS_WEB` e `TOKEN_WEB` com `DISTRIBUIDOR_CHAVE_CRIPTOGRAFIA` (ou
  `MARKETPLACE_CHAVE_CRIPTOGRAFIA`); as colunas do desktop só são lidas enquanto a web não grava as suas.
- Sem `DISTRIBUIDOR_LIBERADO=S`, só chamadas para a própria máquina. As rotinas exigem `DISTRIBUIDOR_AGENDADO=S` e nunca
  rodam com `SAX_SEM_CRON`.
- Se a leitura parou por mais de 3 dias, volta até a última leitura, com limite de 30 dias.
- `ASSINATURA` é o conteúdo que está no SAX e `ASSINATURA_LIDA` o último lido: diferentes = "alterado no distribuidor". O
  status não entra na assinatura.
- "Atualizar" só em orçamento em aberto e sem serviços; mantém setor, tabela de preços e transação do SAX.
- Pedido do desktop é adotado quando tem `APIDISTRIBUIDOR = 'S'`, o mesmo número, empresa 0 ou a da integração e o mesmo CPF/CNPJ.
- Pedido com erro: novas tentativas em 5, 15, 60 e 240 minutos, até 5. A fila segue a mesma regra.
- Cancelado = motivo de cancelamento preenchido ou status na lista da configuração. Cancelado antes de entrar não é importado.
- O envio leva o produto inteiro: qualquer mudança de cadastro, preço ou estoque vira uma pendência só.

## A conferir na homologação com o distribuidor
- Código de status do pedido cancelado e se `motivo_cancelamento` vem sempre preenchido.
- Validade do token e o que a API responde quando ele vence.
- Se `getPedidos` filtra pela data de criação ou de atualização: pela criação, uma mudança em pedido com mais de 3 dias
  não é vista.
- Situação do pedido em que o distribuidor já pode ser importado (hoje todos entram, como no desktop).
- Códigos das formas de pagamento e o uso de `id_tabela_preco`.
