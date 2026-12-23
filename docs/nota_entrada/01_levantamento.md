# Nota de entrada: levantamento e entregas

- **Data:** levantamento e aprovação em 22/12/2026.
- **Aprovação:** "aprovado, sem chamado por ser melhoria" (as 20 decisões, com as opções recomendadas).
- **Fontes:** desktop `../newsax` (ramo develop): `NF.pas` (gravação l. 31445-31465 e 32290-32600; `btnImportarXmlClick` l. 55728; `SincronimoPedidoXML` l. 52083), a janela de produtos da importação (`TFRM_ProdutosImportacaoXML`), `_Shared/DADOS.pas` (recálculo do custo e dos preços, l. 14458-14905) e `ConsNF.pas`. Base de testes consultada só para leitura.

## O que a nota da web deixava de fazer

Vale também para o aplicativo, que usa a mesma `POST /faturamentos`.

| O desktop faz ao salvar | Na web, antes da entrega 1 |
|---|---|
| Recalcula o custo médio conforme a transação | Só marcava o produto para recálculo quando a transação manda |
| Atualiza último custo, última compra e último fornecedor | Não fazia |
| Atualiza o fornecedor do produto (`for_prod`) | Não fazia |
| Baixa o pedido de compra | Não faz (entrega 2) |
| Guarda a data de emissão do fornecedor | Gravava a data de hoje |
| Guarda a chave da NF-e e o XML | A tela não tinha a chave; o XML fica para a entrega 3 |

## Importação de XML no desktop

1. Confere se a chave já foi lançada e se o destinatário é a empresa; nos dois casos só avisa.
2. Procura o produto pelo código do fornecedor, código de barras, número original e outro código.
3. Abre uma janela para relacionar ou cadastrar os não encontrados.
4. Traz itens, impostos, frete, transportadora, volumes, parcelas e observações.
5. Converte o CFOP pela transação e, se ela mandar, recalcula os impostos.

**Defeitos que não serão copiados:** unidade do XML que não existe no produto usa o fator padrão sem avisar; item não encontrado fica fora da nota só com um aviso; o produto novo é gravado antes da nota e continua no cadastro se ela for abandonada.

## Decisões aprovadas (22/12/2026)

**Entrega 1, correção da nota atual**

1. Atualizar custo médio, último custo, última compra e fornecedor do produto pelas regras da transação, com `services/precos`.
2. Data de emissão e chave da NF-e na tela.
3. Notas já lançadas pela web: só listar os produtos afetados, para conferência; nada é recalculado.

**Entrega 2, pedido de compra**

4. Escolher um ou mais pedidos do fornecedor, trazer o saldo pendente e baixar ao salvar, com recebimento parcial.
5. Preço diferente do pedido: avisar.

**Entrega 3, importação do XML**

6. Botão "Importar XML", com conferência antes de preencher a nota.
7. Chave já lançada na mesma empresa: bloquear (o desktop deixa repetir).
8. Destinatário diferente da empresa: avisar e pedir confirmação.
9. Fornecedor não cadastrado: oferecer o cadastro com os dados do XML.
10. Produto não encontrado ou com mais de um resultado: relacionar ou cadastrar ali mesmo; a nota só salva com todos resolvidos, numa transação só.
11. Unidade que não existe no produto: obrigar a escolher unidade e fator.
12. Impostos do XML, recalculando só o que a transação mandar (ICMS, IPI, PIS/COFINS, CFOP).
13. Parcelas do XML, editáveis; sem elas, vale a forma de pagamento.
14. Lotes preenchidos pelo rastro do XML.
15. Respeitar os parâmetros que atualizam NCM, código de barras e modalidade de frete.
16. Guardar o XML junto da nota (`xml_fatur`).

**Etapas seguintes**

17. Entrega 4: lançar NF-e e CT-e a partir de Documentos recebidos, com a mesma conferência.
18. Entrega 5: aceitar cliente na nota (devolução e locação).
19. Entrega 5: ações em lote, começando por CFOP, CST, tributação, ordem de compra e rateio.
20. Fora por enquanto: energia (NF3e), NFS-e e Qive.

Sem tabela nova nas três primeiras entregas. Permissões: 032 para a nota e 009.02 para cadastrar produto.

## Entrega 1: como ficou

- **Custos** (`services/precos/nota_entrada.js`): na mesma transação da nota, só para transação de compra (`TIPO = 'C'`) de entrada. `CUSTO` A, E, I ou P recalcula o custo médio dos produtos não bloqueados, os preços por tabela e os produtos compostos; `ALT_ULT_CUSTO` diferente de `N` grava o último custo, (unitário − desconto) ÷ fator da unidade.
- **Pergunta do custo médio:** com `PERGUNTAR_ATUALIZAR_CUSTO_MEDIO = 'S'`, a tela pergunta e manda `atualizar_custo_medio`. Sem o campo (aplicativo), atualiza.
- **Chave:** 44 dígitos com dígito verificador, só em série de terceiros, com o número e o modelo da nota. Repetida na mesma empresa: 409. CNPJ diferente do fornecedor: aviso.
- **Emissão:** até hoje e até a data de entrada. Data diferente de hoje exige 032.02.
- **Exclusão:** devolve custo médio, último custo, última compra e preços ao que eram, se ninguém mexeu neles depois. Se o custo médio mudou depois da nota, a exclusão é recusada (409). O registro em `for_prod` não volta.
- **Conferência das notas antigas:** `node scripts/conferir_custos_nota_entrada.js <prefixo> [--desde AAAA-MM-DD] [--csv arquivo.csv]`, só leitura. Reconhece a nota da web pelo registro de inclusão no log; base sem esse log não lista nada.

**Diferenças em relação ao desktop:** a média é calculada uma vez por produto, com todos os itens dele; custo calculado zerado não substitui um custo que existia; margem de 100% ou mais não zera o preço (nos dois casos a nota avisa); a exclusão desfaz o custo, o que o desktop não faz.
