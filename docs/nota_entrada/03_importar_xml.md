# Nota de entrada: importar o XML do fornecedor (entrega 3)

Decisões 6 a 16 do [levantamento](01_levantamento.md). Sem mudança de estrutura no banco.

## Como ficou

- **Tela:** botão "Importar XML" no bloco de produtos (computador e celular), depois da empresa e da transação. A janela de conferência mostra o que falta resolver; com tudo resolvido, "Preencher a nota".
- **Conferência:** `POST /faturamentos/entrada/xml` (032.01), só leitura. A tela chama de novo a cada escolha; nada fica guardado entre as chamadas.
- **Gravação:** `POST /faturamentos` com `importacao_xml: { xml, confirmar_destinatario }` e, nos itens, `xml_item`, `produto_novo` e `unidade_nova`. A API lê o XML outra vez: impostos, chave, número e emissão nunca vêm da tela.
- **Código:** `services/compra/xml_nota/` (`leitura`, `casamento`, `impostos`, `conferencia`, `gravacao`) e `services/fiscal/tributacao/valores_informados.js`.
- **Exemplo fictício:** `node demo/xml_nota_exemplo.js [numero] > nota.xml`.

## Regras

| Assunto | Regra |
|---|---|
| Arquivo | NF-e modelo 55. NFC-e, CT-e, evento, nota cancelada ou denegada: 422. Sem protocolo ou de homologação: só avisa |
| Chave já lançada na empresa | 409, na conferência e ao salvar |
| Destinatário diferente da empresa | Pede confirmação; sem ela, 422 ao salvar |
| Fornecedor | Pelo CNPJ/CPF. Não cadastrado: abre o cadastro com os dados do XML. A nota tem de ser do emitente do XML |
| Produto | Nesta ordem: código do fornecedor, descrição gravada como código, código de barras (produto ou unidade) e, com confirmação, referência ou outro código. Mais de um: a pessoa escolhe |
| Produto novo | Mesma validação do cadastro de produtos; gravado na transação da nota (009.02) |
| Unidade | Mesma sigla ou sinônimo único (UN, UND, UNID...). Sem ela: escolher uma do produto ou incluir com o fator (009.03) |
| Itens | Todos os itens do XML têm de estar na nota. Quantidade, preço ou desconto alterado: avisa e calcula pelas alíquotas do XML |
| Impostos | Os do XML, com os valores exatos. `VALIDAR_REGRAS_ICMS_XML_ENTRADA`, `VALIDAR_REGRAS_IPI_XML_ENTRADA` e `VALIDA_REGRA_PIS_COFINS_XML_ENT` da transação mandam calcular o grupo pela regra |
| CFOP | Relação da transação (`relacao_cfop_transacao`); sem relação, o final do CFOP do XML, com aviso. `VALIDAR_REGRAS_CFOP_XML_ENTRADA = 'S'`: pela regra |
| Parcelas | As do XML, quando somam o total. Trocar a forma de pagamento volta para as dela |
| Lotes | Os do rastro do XML, no produto que controla lote |
| Pedido de compra | Os citados no XML (`xPed`) ou os escolhidos na conferência; a linha é dividida pelo saldo |
| Código do fornecedor | Gravado em `for_prod`; se já é de outro produto, a ligação é mantida e a API avisa |
| Parâmetros | `ATUALIZAR_NCM_PRODUTO`, `ATUALIZAR_COD_BARRAS_PRODUTO` (só na unidade de fator 1) e `IMPORTAR_MODALIDADE_FRETE_XML` (da empresa) |
| XML | Guardado em `xml_fatur`; sai junto na exclusão da nota de entrada |
| Permissões | 032.02 (data de emissão) e 033.19 (impostos digitados) não são exigidas para o que vem do XML |
| Produto repetido | `VER_REPETIDO` da empresa não barra itens repetidos no próprio XML |

## Revisão do banco (consulta na base de testes)

| Tabela | Situação |
|---|---|
| `xml_fatur` | Único por nota (`FATUR`). Há XML de notas já excluídas: a exclusão pela web passa a apagar o da nota de entrada |
| `for_prod` | Há pares repetidos, linhas sem código e códigos ligados a mais de um produto: por isso o ambíguo é sempre escolhido pela pessoa |
| `unid_prod` | Único por produto e item; tem código de barras por unidade |
| `relacao_cfop_transacao` | Algumas linhas sem transação: ignoradas |

## Diferenças em relação ao desktop

- Unidade que não existe no produto nunca recebe fator padrão sem avisar.
- Item não encontrado impede a nota; no desktop ficava fora, só com um aviso.
- Produto novo é gravado junto com a nota; se a nota não grava, ele também não fica.
- ICMS-ST já retido antes (CST 60, CSOSN 500) não soma na nota.
- `GERA_REFERENCIA_CODIGO_BARRAS`, produto com grade e NF3e continuam só no desktop. A NFS-e entrou na [entrega 8](08_xml_nfse.md).

## A confirmar

- **Contador:** o CST do IPI da saída vira o da entrada como no desktop (acima de 50, menos 50; os demais, 49). Com isso o CST 50 (tributado) entra como 49 (outras entradas), e não como 00.
- **CNPJ alfanumérico:** chave de acesso com letras ainda não é aceita em nenhuma tela da nota; a importação recusa com a orientação.
