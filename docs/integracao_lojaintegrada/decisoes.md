# Integração Loja Integrada — decisões (17/12/2026)

Levantamento: `levantamento.md`. Alteração sem chamado: "Melhoria interna: integração com a Loja Integrada no SAX Web
(como no desktop)". Todas as decisões abaixo foram aprovadas como recomendadas.

## Decisões
1. **Catálogo**: o vínculo produto do SAX × produto da loja continua **manual**, como no desktop (códigos da loja em
   Produtos / Grades / Padronizados > Mais ações > Loja Integrada). O SAX não cria produto na loja por enquanto.
2. **Situação do pedido**:
   - pago (situação aprovada na loja: `pedido_pago`, em separação, enviado, entregue...) → **pedido aprovado (AI)**, ou
     orçamento com a opção do desktop "pedidos pagos entram como orçamento";
   - `aguardando_pagamento` → **orçamento (EA)**;
   - `pagamento_em_analise` → também **orçamento (EA)** (opção própria, ligada por padrão);
   - orçamento que é pago depois é aprovado no SAX (se ninguém alterou o orçamento: versão conferida);
   - cancelado na loja → cancelado no SAX, se ainda não faturado e com a opção "Cancelar no SAX" (coluna do desktop
     `SINCRONIZAR_CANCELADOS`, que o desktop gravava mas não lia).
3. **Pagamento**: de-para da forma de pagamento da loja (`forma_pagamento.codigo`, ex.: `pagsegurov2`, `mercadopagov1`,
   `pagali-pix`, `boleto`) → tipo de recebimento (e, opcional, forma de pagamento do SAX), com as parcelas que a loja
   informa (`parcelamento.numero_parcelas`). Mesma regra aprovada para o Magento 2: forma sem de-para entra com o tipo
   padrão da integração e a pendência "Forma de pagamento sem de-para".
4. **Cliente já cadastrado**: só os campos vazios são preenchidos; o endereço de entrega vai só no pedido. O desktop
   sobrescrevia o endereço do cadastro (defeito).
5. **Cupom = vendedor**: mantido (lista cupom → vendedor da integração). Cupom sem vendedor ligado usa o vendedor padrão
   com aviso no pedido (o desktop recusava o pedido).
6. As colunas que o desktop não usa mais (FTP, características, CONEMB/OCOREN, fila FEED) ficam fora da tela web.
7. Sem cliente em produção para conferir: no 192.168.100.241 só a base `dke` tem a integração (duas empresas inativas,
   2 produtos ligados). Testes só com o simulador (`demo/lojaintegrada_simulado.js`).

## Regras técnicas
- **Quem processa**: `PROCESSADO_POR = 'WEB'` faz a API importar os pedidos e enviar a fila da empresa. Ao gravar
  "SAX Web", a tela desliga `INTEGRACAO_AUTOMATICA_ATIVA` da empresa para o serviço do desktop não importar em dobro.
  Pedido já importado pelo desktop (`cad_orca.LOJA_INTEGRADA = 'S'`, mesma filial, `ID_INTERNA` = número) é adotado,
  não importado de novo.
- **Chaves**: a chave da API e a da aplicação são gravadas cifradas (AES-256-GCM) em `CREDENCIAIS_WEB`; a chave de
  criptografia fica no ambiente da API (`LOJAINTEGRADA_CHAVE_CRIPTOGRAFIA`). As colunas do desktop
  `CHAVE_API`/`CHAVE_APLICACAO` só são lidas enquanto a web não grava as suas; a web nunca grava nelas.
- **Chamadas**: só para a máquina local sem `LOJAINTEGRADA_LIBERADO=S`; rotinas agendadas só com
  `LOJAINTEGRADA_AGENDADO=S` (pedidos a cada 5 minutos).
- **Leitura incremental**: `pedido/search/?since_atualizado=` a partir da última `data_modificacao` lida, menos 10
  minutos de folga; registro único por empresa + número (`pedido_lojaintegrada`); erro em um pedido não impede a leitura
  avançar (novas tentativas em 5, 15, 60 e 240 minutos, até 5).
- **Padronizado** no pedido: o valor da loja é dividido pelos itens do padronizado na proporção dos seus preços (o
  desktop recusava quando o valor da loja era maior e multiplicava a quantidade errado).
- **Transportadora**: por estado (opção do desktop), depois pela forma de envio da loja (`cad_forn.LOJAINTEGRADA_ID`),
  depois a transportadora padrão da integração; sem nenhuma, o pedido entra sem transportadora (o desktop recusava).
- Permissões: 1014 (Consultar, Alterar, Testar conexão) ou 315; ações 433.65 (integrar objetos), 433.66 (sincronizar
  pedidos) e 433.67 (excluir pendências) — os mesmos códigos do desktop.
