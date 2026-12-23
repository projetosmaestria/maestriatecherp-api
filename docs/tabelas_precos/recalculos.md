# Tabelas de preços: copiar, atualizar pela base e atualizar dependentes

Ações do "Mais ações" de **Compra e Estoque > Custos e preços > Tabelas de preços** (`TabPrecos.pas` do desktop).
Decisões aprovadas em 23/12/2026.

## O que cada ação faz

| Ação | Regra |
|---|---|
| Copiar para outra tabela | Preços, promoções e margens da tabela aberta vão para a tabela escolhida. Descontos máximos e níveis são opcionais (já marcados) |
| Atualizar pela tabela base | Preço da tabela = preço da base com o reajuste do cadastro (percentual ou valor), arredondado nas casas da empresa |
| Atualizar dependentes | O mesmo cálculo em todas as tabelas que têm a aberta como base (dá para desmarcar alguma) |

## Decisões

1. Permissões: 024.03 (alterar a tabela) **e** 009.22 (preços do produto). Só entram tabelas liberadas ao usuário.
2. Prévia obrigatória: preço atual, novo, diferença e contagens.
3. A cópia sempre leva preços, promoções e margens; descontos máximos e níveis em caixas já marcadas.
4. A cópia nunca leva nome, situação, padrão/consulta, site, códigos de integração, tabela base e regras de ajuste.
5. Destino que depende de outra tabela é recusado: a próxima atualização pela base desfaria a cópia.
6. Produto sem preço na origem mantém o preço que tem no destino.
7. Produto que falta na tabela ganha a linha já com o preço (e o LBV calculado pelo preço).
8. Até 1.000 produtos grava na hora, tudo ou nada; acima, segundo plano com aviso no sino. Em segundo plano grava em lotes de 100;
   se um lote falha, repete produto a produto e lista os que ficaram de fora.
9. Ao salvar o cadastro com a base ou o reajuste alterado, a tela pergunta se atualiza os preços e abre a prévia.

## Regras que vêm do desktop

- Tabela (ou produto) que ajusta pelo **lucro bruto**: a atualização pela base aplica o reajuste no LBV e mantém o preço; o preço
  só muda no produto que está sem preço.
- Na regra por preço, o LBV gravado da dependente é mantido, como no recálculo pelo custo.

## Diferenças em relação ao desktop

- O desktop não confere permissão, não usa transação e regrava o custo do produto ao atualizar. Aqui o custo não é tocado.
- O desktop copiava também situação, site, tabela base e códigos de integração, e não levava margens e descontos máximos.
- A promoção da dependente não é recalculada: o custo não mudou.
- Se o reajuste deixar algum preço zerado ou negativo, nada é gravado (422 com os produtos).

## Onde está

- Cálculo e gravação: `services/precos/recalculo_tabelas.js` (testes em `test/precos/recalculo_tabelas.test.js`).
- API: `POST /tabela_preco_cadastro/:id/recalculo/previa` e `POST /tabela_preco_cadastro/:id/recalculo`.
- Histórico: cada produto alterado, e a tabela que recebeu os preços; `log_prod` com a origem `RC`.
- Sem mudança de estrutura no banco. Os preços próprios das grades (`grade_tabprecos`) ficam de fora.
