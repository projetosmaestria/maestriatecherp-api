# Magento 2: marcação do produto e da grade para a loja

Data: 24/12/2026. Decisão 8 do levantamento das últimas telas de Vendas ("Marcar produto e grade para a loja, por empresa,
com os sites"), aprovada pelo usuário no mesmo dia. Fonte: desktop `../newsax`, ramo develop,
`_Shared/integracoes/magento2/uFrmProdutoFilialMagento2.pas`.

Onde: Produtos e Grades > Mais ações > Magento 2. O item só aparece com a integração ligada em alguma empresa liberada ao
usuário. Em Produtos ele substitui o antigo "Enviar à loja Magento 2", que virou o botão "Enviar agora" da janela.

## O que é igual ao desktop

- Por empresa: enviar à loja, ativo na loja (`ATIVO_PAINEL`), visibilidade (1 ou 4), SKU e lojas (sites).
- Registro sem marcação traz as lojas padrão da integração (`integracao_magento2_lojas`), se houver e estiverem ativas.
- Na grade, pergunta se o "enviar" e o "ativo" valem também para os produtos dela.

## O que muda na web

1. Grava só as empresas enviadas, numa transação. O desktop apagava os SKUs e as lojas de todas as empresas e regravava só
   os das empresas com a integração ativa.
2. Um SKU por empresa (chave única `UNQ_PRODUTO_MAGENTO2_IDS`); o desktop aceitava uma lista. Quando há mais de um gravado,
   aparece o primeiro, o mesmo que o envio usa, e os outros só saem se o SKU for alterado.
3. SKU novo que já é de outro produto ou grade da empresa é recusado. SKU que não mudou não é conferido, para não travar as
   outras alterações de quem já tinha repetição.
4. Loja inativa não entra em marcação nova; a que já estava marcada fica. É aqui que o "ativo" do cadastro das lojas age.
5. Ao salvar uma alteração, o registro marcado entra na fila do cadastro, se a integração estiver ligada. O desktop fazia
   isso só com a grade. Nas empresas processadas pelo desktop, a pendência fica para ele.
6. Registro sem marcação vem com "ativo na loja" ligado (o padrão da coluna); o desktop trazia desligado.
7. O prazo adicional (cross-docking) não aparece: nem o desktop nem a web o enviam à loja. O valor gravado é mantido.
8. Permissões: consultar 1014.01, 315.01 ou 433.68; alterar 1014.03, 315.03 ou 433.68; enviar agora 433.68.
9. Serviço padronizado continua só no desktop até algum cliente usar (decisão 9 do levantamento).

O banco não muda.
