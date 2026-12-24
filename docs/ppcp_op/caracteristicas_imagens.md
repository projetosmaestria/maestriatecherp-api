# PPCP — características e imagens da ordem de produção

Decisões aprovadas em 22/12/2026 (11 itens). Telas: PPCP > Ordens de produção > Nova, Editar, Duplicar e Visualizar.
Código: `services/ppcp/caracteristicas_producao.js`, `services/ppcp/imagens_producao.js`,
`controllers/ppcp/ordens_producao_imagens.js`. Testes: `test/ppcp/caracteristicas_imagens.test.js`.
Banco: `scripts_banco/script_ppcp_op_caracteristicas_imagens.sql`.

## Características (`producao.carac_prod`)

1. A ordem nova copia as características do produto; o valor pode mudar só na ordem, e dá para incluir e remover.
2. Características do tipo texto também valem, na coluna nova `VALOR_TEXTO` (até 20 caracteres). O desktop só lê `VALOR`
   (número) e, ao alterar a ordem por lá, apaga e grava de novo as características: o texto se perde.
3. O Gerador de OPs copia as do produto; a ordem com o saldo e a duplicação copiam as da ordem de origem.
4. Trocar o produto recarrega a lista, com aviso quando algo foi editado.
5. No `PUT /ordens_producao/:id`, corpo sem `caracteristicas` não mexe nelas.

## Imagens (`publico.fotos_producao`)

6. JPG, PNG (vira JPG) e PDF, até 5 MB cada e 10 por ordem; o mesmo arquivo não entra duas vezes.
7. O conteúdo fica sempre no banco. Com `GRAVAR_FOTO` diferente de `I`, o desktop espera um caminho de arquivo e não as
   exibe: a tela avisa.
8. Na ordem salva, cada ação grava na hora; na ordem nova, os arquivos sobem logo depois de salvar. Duplicar não copia.
9. O conteúdo só sai com o token do usuário e nas ordens que ele vê.
10. Excluir a ordem apaga as imagens dela.

## Permissões e histórico

424.01 consulta, 424.02 cria, 424.03 altera. Quem só tem a 424.02 inclui imagens na ordem que ele mesmo criou na última
hora. Ordem encerrada é só consulta (409). Tudo entra no histórico da ordem.

## Relatório

O PDF da ordem traz as características e as imagens JPG; o PDF anexado é só citado.

Na listagem (24/12/2026, `controllers/ppcp/ordens_producao_filtros.js`):

- Colunas: Características ("Comprimento: 1.180 MM; Cor: Preto fosco"), Imagens (quantidade), Componentes separados (componentes com lote separado em Separar estoque) e Encerrado parcialmente (o que a última operação apontou e já entrou no estoque).
- Filtro avançado: Características (nome ou valor; procura em cada uma, com ou sem o ponto de milhar), Valor de uma característica (só as do tipo número; a ordem que não tem a característica fica de fora, `semRegistroFora` de `utils/filtro_avancado.js`), Com imagens ou PDF, Com estoque separado, Com encerramento parcial e Quantidade encerrada parcialmente.
- Na base sem `VALOR_TEXTO`, só as características do tipo número aparecem e são filtradas.
