# Integração SIS eCommerce — decisões (19/12/2026)

Levantamento: `levantamento.md`. Alteração sem chamado: "Melhoria interna: integração com a SIS eCommerce no SAX Web
(como no desktop)". As 11 decisões abaixo foram aprovadas como recomendadas.

## Decisões
1. **Arquitetura** igual à da Loja Integrada: tela em Integrações; "Quem processa = SAX Web" desliga a integração
   automática do desktop da empresa; token cifrado; fila com tentativas limitadas e aviso no sino; permissões 1014 e
   433.71/.72/.73.
2. **Situação**: status dos pedidos → pedido aprovado (AI); status dos orçamentos → orçamento (EA); orçamento importado
   que aparece depois no status dos pedidos vira pedido aprovado (se ninguém alterou o orçamento no SAX). Registro único
   por empresa + número; pedidos já importados pelo desktop são adotados, não importados de novo.
3. **Leitura** a cada 5 minutos, todas as páginas, sem reimportar; erro num pedido não trava os outros (novas tentativas
   em 5, 15, 60 e 240 minutos, até 5).
4. **Pagamento**: de-para da forma de pagamento da loja → tipo de recebimento (e forma do SAX); sem de-para entra com o
   tipo padrão e a pendência "Forma de pagamento sem de-para". Parcelas as da loja.
5. **Cliente já cadastrado**: só os campos vazios são preenchidos; o endereço de entrega vai só no pedido.
6. **Vendedor**: cupom → vendedor; sem cupom (ou cupom sem vendedor) → vendedor padrão, obrigatório com o SAX Web.
7. **Canal sem filial** → empresa da integração, com aviso no pedido.
8. **Estoque e preço**: defeitos corrigidos (estoque atual, id 0, "cadastrado" como sucesso); produto sem vínculo não é
   enviado; promoção marcada dentro da validade vale.
9. **IPI do padronizado** corrigido.
10. Colunas sem uso ficam fora da tela web.
11. Testes só com o simulador (`demo/sisecommerce_simulado.js`), sem chamar loja real.

## Regras técnicas
- Token gravado cifrado (AES-256-GCM) em `CREDENCIAIS_WEB` com a chave `SISECOMMERCE_CHAVE_CRIPTOGRAFIA`; a coluna
  `TOKEN` do desktop só é lida enquanto a web não grava o seu.
- Chamadas só para a máquina local sem `SISECOMMERCE_LIBERADO=S`; rotinas agendadas só com `SISECOMMERCE_AGENDADO=S`.
- Canais de venda e formas de envio são editados na tela da integração (o cadastro de fornecedores da web não tem esses
  campos): `GET/PUT /integracao/sisecommerce/canais`.
- Grade: ao gravar o vínculo pode-se aplicar o "integrar" a todos os produtos da grade (`aplicar_produtos = 'S'`), como a
  pergunta do desktop.
- Pedido gravado com `SISECOMMERCE = 'S'`, `EMPRESA_SISECOMMERCE_ID`, `ID_INTERNA` = número da loja, intermediador do
  canal, centro de custo do canal e transportadora pela forma de envio (ou a padrão, com aviso).
