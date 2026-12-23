# Lançamento de orçamento de venda — SAX desktop × SAX Web

Data: 20/11/2026. **Este documento só levanta e compara.** Nada foi alterado em código, banco, wiki, artefato ou desktop.

Pedido: comparar o lançamento de um orçamento (cadastro de orçamento/pedido de venda, `cad_orca` como orçamento) no SAX
desktop com o SAX Web e listar todas as diferenças.

Fontes:
- Desktop: `../newsax/Forms And Units/VENDAS/CadOrcamentos.pas` (40.221 linhas) e `.dfm`, `ORCAMENTOS.pas` (consulta,
  finalização, impressão e envio), `controller/uFuncoesGenericasOrcamento.pas` (`FuncaoFinalizarOrc`),
  `FuncoesVendas.pas` (desconto máximo e mínimo), `uFrmDescontoProdutosOrcamento.pas`, `objetos/uPedidoUtils.pas`,
  `_Shared/uClienteUtils.pas` (`BloqueiaVenda`). Arquivos latin1; as linhas citadas são as do original. O ramo local do
  newsax estava em `tarefa/separacao-trava`, mas esses arquivos são idênticos aos do `develop` (`git diff develop` vazio).
- SAX Web: `../saxweb3.0/app/Controllers/Sales.php`, `app/Views/sales/budget.php` e `m_budget.php`,
  `public/dist/js/pages/sales_new.js`, `pages/sales_modules/` (`helper_form_sale.js` = **hfs**, `busca_cliente.js`,
  `impostos.js`, `campos_fiscais.js`, `salvar.js`), `public/dist/js/general/sales/`.
- API: `controllers/vendas/pedido_venda_gravacao.js` (= **grav**), `pedido_venda_parametros.js` (= **par**),
  `pedido_venda.js`, `pedido_venda_acoes.js`, `pedido_venda_formulario.js`, `services/vendas/pedido_impostos.js`,
  `services/fiscal/tributacao/`, `services/precos/bloqueio.js`.
- Banco: não foi preciso consultar.

Siglas de gravidade:
- **FALTA** — falta na web (o desktop faz e a web não);
- **DIF** — existe nos dois, mas funciona diferente;
- **WEB+** — a web faz e o desktop não;
- **DEF-D** — defeito do desktop (a web não deve copiar);
- **DEF-W** — defeito encontrado na web.

Os itens marcados "leitura do código" não foram testados na tela.

---

## 1. Resumo

O desktop lança o orçamento num formulário enorme (`TCad_Orcamentos`, 580 procedimentos, abas Dados, Produtos,
Serviços, Grades, Check-lists, Observações, Transporte, Totais/Impostos/IBS-CBS, Condições, Parcelas/Simulador,
Parcelas de serviços, Vendedores/Indicações, Contrato, Assinaturas). Grava sempre como **EA**; a conversão em pedido
é a ação separada **Finalizar (converter em Pedido)** da consulta (017.11), que concentra as travas comerciais
(cliente bloqueado, crédito, estoque, margem, preço mínimo, validade vencida).

A web usa o formulário único `sales/budget` e grava pela API única (`POST/PUT /pedidos_venda`). A gravação é mais
segura (transação, recálculo de totais e impostos na API, auditoria, versão contra alteração simultânea, preserva
separado/faturado). Em compensação, **faltam quase todas as travas comerciais do desktop** (bloqueio e crédito do
cliente, preço mínimo, regras de liberação, estoque), **a comissão não é gerada**, não há validade editável,
condições de pagamento flexíveis, vários vendedores, nem ajustes de tributação por item. "Aprovar" na web equivale
ao "Finalizar" do desktop, mas sem as conferências da finalização.

---

## 2. Comparação por assunto

### 2.1 Cabeçalho

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| C1 | Empresa: `ZCAD_PARAFILIAL_PADRAO_ORCA` define a inicial; `EXIGIR_EMPRESA='N'` permite "(QUALQUER)"; empresa padrão do cliente (`EMPRESA_PADRAO_ID`) troca a empresa ao escolher o cliente (co.pas 7449) | Primeira empresa ativa (`sales_new.js:78-91`); obrigatória | Não usa a empresa padrão do parâmetro nem a do cliente; não existe "Qualquer" | DIF |
| C2 | Data de cadastro editável com 017.73 (13834); log '5' se mudou | Oculta; a API grava a hora do servidor (grav:669) | Web não permite retroagir a data | DIF (aceitável) |
| C3 | **Data de validade** visível; valor inicial hoje + `DIAS_VALIDADE_ORCAMENTO` (orc.pas 5135); editável só com 017.66 (14902); OS usa `PRAZO_APROVACAO_OS` | Sem campo; API grava cadastro + `DIAS_VALIDADE_ORCAMENTO` só na inclusão (par:158); validade só aparece na visualização | Vendedor não vê nem altera a validade; 017.66 sem uso | FALTA |
| C4 | Vendedor: regras `ZCAD_PARAVENDEDOR_PRINC` (L/V/O) e `VENDEDOR_SEC` (L/C) decidem se vem o do cliente, o logado ou vazio (co.pas 7613-7660) | Vem o do cliente, ou o logado se for tipo "V" (`sales_new.js:167-184`) | Parâmetros de vendedor principal/secundário ignorados | DIF |
| C5 | Vendedor × setor: sem 050.08, o vendedor precisa ter permissão no setor (MSG_142, `VerificaPermissaoSetor` 35596) | Não confere | | FALTA |
| C6 | Setor, centro de custo, tipo de pedido, série, Id. interna, contato, previsão de entrega, dados complementares | Os mesmos (`budget.php:336-412`), parte por `parametro_campos` | Equivalentes | — |
| C7 | Projeto, atividade, mídia, campanha, evento, cliente financeiro (`CLIENTE_FINANC`), responsável financeiro, pedido de compra/pedido parceiro, prazo de faturamento, lote de orçamentos, ambiente | Não existem (o catálogo marca mídia/projeto/atividade "só no desktop") | Campos e obrigatoriedades `ZCAD_FILIALPROJETO_OBRIGATORIO`, `ATIVIDADE_OBRIGATORIA`, `EXIGIR_MIDIA`, `EXIGIR_CLIENTE_FINANCEIRO` não valem na web | FALTA |
| C8 | Consumidor final editável só com 017.78 (13822); pronta-entrega com 017.19 (13825) | Consumidor final vem do cliente e é editável sem permissão; pronta-entrega não está no formulário | | DIF |
| C9 | Saldo de crédito do cliente e saldo da conta corrente do vendedor no formulário | Não mostra | | FALTA |
| C10 | Ordem de compra do cliente por item (menu, sem permissão, 25844) | Não existe | | FALTA |

### 2.2 Cliente

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| L1 | Sem 001.18 só aceita cliente do próprio vendedor ou sem vendedor (co.pas 7368-7370) | A busca e o `GET /cliente/:id` não restringem pela carteira; 001.18 só vale para alterar/excluir cliente | Vendedor lança orçamento para cliente de outro vendedor | **FALTA** |
| L2 | Cliente inativo recusado com `ZCAD_FILIALVER_CLIENTE_INATIVO` (MSG_011, 7376) | Busca só ativos; API recusa com `VER_CLIENTE_INATIVO` (par:176) | Equivalente | — |
| L3 | **Bloqueio de venda** (`TClienteUtils.BloqueiaVenda`, co.pas 17405-17829; uClienteUtils 229): bloqueio manual, inativo, cheques em carteira e devolvidos, desconto máximo, variação abaixo da tabela, dias sem comprar, **títulos vencidos**, **limite de crédito** (títulos + pedidos em aberto + atual), SERASA vencido, sucata; regras de liberação por vendedor×item (`LiberaVenda`); liberação com 017.21 ou por senha (`TForm_LiberaVenda`); bloqueio por rede/grupo (`BLOQUEAR_GRUPO`) | Nada disso existe (nem na gravação nem na aprovação) | Maior lacuna comercial | **FALTA** |
| L4 | Ao escolher: mostra observações do cliente (MSG_012) e copia para a observação com `COPIAR_OBS_CLIENTE_NO_ORCAMENTO` | API copia na gravação (par:150); a tela não mostra a observação do cliente | Vendedor não vê o aviso do cadastro | DIF |
| L5 | Contato padrão do cliente preenchido; contato obrigatório pelo cliente (`EXIGIR_CONTATO`) e pelo parâmetro | Obrigatoriedade igual na API (par:175-178); contato não é preenchido | | DIF (leve) |
| L6 | Orçamento/OS com prazo expirado do cliente (`VERIFICAR_PRAZOS_ORCAMENTOS_OS`) exige 017.71/395.02 para lançar novo | Orçamento: 017.71, só com a validade vencida (travas.md) | | FEITO (OS: FALTA) |
| L7 | `VERIFICA_ORCAMENTO_ABERTO` avisa orçamentos em aberto do cliente | Também (par:231-240) | Equivalente | — |
| L8 | Endereço de entrega editável (019.29) e aberto automaticamente com `INFORMAR_ENDERECO_CLIENTE_VENDA` + 017.32 | Endereço copiado na gravação; não aparece nem é editável | | FALTA |
| L9 | Desconto/acréscimo do cliente (`PERC_DESC`, `PERC_ACRESC`), fator de valor (`VAL_FATOR`) e desconto por produto do cliente (`desc_prod`) entram no preço | Não usados | Preço diferente para o mesmo cliente | **DIF** |
| L10 | Dia de vencimento padrão do cliente (`DIA_VENC_PADRAO`) e formas de pagamento do cliente (`cliente_formas_pagamento`, ver todas com 017.51) | Não usa o dia padrão; formas sem restrição por cliente | | DIF |
| L11 | Trocar o cliente reprocessa preços dos itens | Remove produtos sem a tabela escolhida, com aviso (`sales_new.js:326-372`) | | DIF |
| L12 | — | Editar o cadastro do cliente num modal sem sair da tela | | WEB+ |
| L13 | — | Busca de cliente própria, fora do componente `helpers/buscas/cliente.js` | Contraria a regra do CLAUDE.md | DEF-W |

### 2.3 Itens

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| I1 | Busca por código, código de barras (inclusive de unidade, `CONS_CODBARRAS_PESQ_PROD`), identificação 1/2, referência, etiqueta de balança; só tipos de `TIPOS_PROD_ORCA` | Por código digitado ou modal da lista; celular lê código de barras | Sem referência, identificações, balança e filtro de tipos | DIF |
| I2 | Unidade e fator escolhidos por item (017.65; `unid_prod`, fator do setor) | Não escolhe; API grava a unidade padrão de saída; linha mostra "UNID" fixo | Não vende em caixa/fardo etc. | **FALTA** |
| I3 | Item com complemento (copia `COMPLEMENTO_NFE`), especificação, ambiente, contato, volumes, previsão de entrega por item (017.59), rastreabilidade, setor de estoque por item, situação do item (aprovado/reprovado/cortesia/garantia/produção/repasse/trazido pelo cliente/permuta) | Nenhum desses campos; complemento do produto é preservado só se já existia | | FALTA |
| I4 | Inativo (`VER_INATIVO`) e `BLOQ_RECALC` recusados ao incluir | API recusa inativo com `VER_INATIVO` (par:210) e bloqueado (grav:652); leitura por código aceita inativo na tela | Equivalente na gravação | — |
| I5 | Repetido: `VER_REPETIDO` + `AGRUPA_PRODUTOS_VENDA` (bloqueia ou pergunta se soma) | Só bloqueia com `VER_REPETIDO` (par:213) | Sem opção de somar | DIF |
| I6 | Produtos associados entram sozinhos (`InserirAssociacoes`) | Não existe | | FALTA |
| I7 | Grades (aba própria, desconto máximo por grade), características (peso/volume), composição (017.33/017.34), lotes/séries (009.23) | Não existem (grava `GRADE=0`) | | FALTA |
| I8 | Padronizados (015.01), com desconto do padronizado e `ALTERAR_PADRONIZADO` | Inclui padronizado (`hfs.js:1055`) | Sem as regras de desconto/valor do padronizado | DIF |
| I9 | "Produtos/serviços comprados pelo cliente / pela rede" incluem itens no orçamento | Histórico de compras só para consulta | | DIF |
| I10 | Estoque atual/real no item; pergunta se estoque insuficiente (MSG_108); destaque na grade; `VERIFICA_ESTOQ_GRAVAR_ORCAMENTO` bloqueia ao gravar (supervisor pode) | Mostra estoque real; não confere | | **FALTA** |
| I11 | Margem mínima (`bloq_venda.MARGEM_MIN`) pede confirmação ao incluir (MSG_110) | Não existe | | FALTA |
| I12 | Aviso de garantia (`AVISO_GARANTIA`) | Não existe | | FALTA |
| I13 | `QUANTIDADE_ZERO_ORCAMENTO`: aceita quantidade zero e mostra "Excluir produto" | Quantidade > 0 obrigatória (grav:233); catálogo marca "só no desktop" | Coerente com a decisão | — |
| I14 | Itens de pedido apagados e regravados a cada alteração (perde separado) | Preserva separado e faturado; não deixa reduzir/remover item movimentado | | WEB+ |
| I15 | Serviço: preço do cadastro + acréscimo/desconto do cliente e da forma | Preço do serviço **não é preenchido** (`hfs.js:1406`) | | DEF-W |
| I16 | Complemento do serviço | Web envia sempre `""` e apaga o complemento lançado no desktop (`sales_new.js:1167`) | | DEF-W |

### 2.4 Preço

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| P1 | Tabela: do cliente → padrão do vendedor → `TABELA_PRECO_PADRAO_ID`; `TABELA_PRECO_UNICA_OBRIGATORIA`; troca de tabela no item ou em todos com 017.36; `MOSTRATPRECOCLI` | Do cliente → primeira do cliente → `padrao=S`; uma tabela no cabeçalho para todos os itens | Sem tabela por item e sem 017.36 | DIF |
| P2 | Promoção (`PROMOCIONAL_MARCADO`, validade) e `PROM_DIRETA` | Preço promocional só exibido no texto do modal | Não aplica promoção | **FALTA** |
| P3 | Produto indexado × `ZCAD_PARAINDICE`; múltiplas moedas | Não existe | | FALTA |
| P4 | Preço com acréscimo/desconto do cliente e da forma de pagamento (`APLICAR_DESCONTO_CLIENTE` E/embutido) | Não | Mesmo item sai com preço diferente | **DIF** |
| P5 | Valor unitário editável só com 017.61; `BUSCAR_TAB` procura a tabela do preço digitado; `EDITAR_VAL_UNIT` lança a diferença como desconto | Preço livre, sem permissão | Vendedor muda o preço sem controle | **FALTA** |
| P6 | **Preço mínimo**: campo não aceita abaixo; liberação com senha do supervisor (`DESCONTO_ACIMA_MAX_SUPERVISOR`, liberador com 017.14) e conferido de novo na finalização | Só exibido no texto (e 0,00 pela lista); nenhuma conferência | (o cadastro de padronizados da API já tem a regra, `services/vendas/padronizado/regras.js:130`) | **FALTA** |
| P7 | Venda abaixo do custo: `PERMITIR_VENDA_ABAIXO_CUSTO` + 017.72 (item e desconto geral) | Igual na API (par:219-226) | Equivalente | — |
| P8 | Valor zero: `UNIT_ZERADO` | Igual (par:202) | — | — |
| P9 | Tipo de tabela P/UC/CM (F12, 017.18) e "Atualizar preços" | Não existe | | FALTA (baixa) |

### 2.5 Descontos e acréscimos

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| D1 | Desconto máximo por **produto/tabela/unidade** (`descmax_prod`, com `USAR_DESC`) ou da **forma de pagamento** (`cad_fpgt.DESC_MAXIMO`); grade `descmax_grade` | Valor único global `bloq_venda.DESC_MAXIMO` (front corta sem aviso; API recusa, grav:612) | Fonte diferente: o mesmo desconto passa num e é recusado no outro | **DIF** |
| D2 | Acima do máximo: liberação pela senha do supervisor (017.14) com log | Só recusa | | FALTA |
| D3 | Desconto inicial do item: `desc_prod` do cliente, desconto da forma | Começa zerado | | FALTA |
| D4 | Desconto geral nos produtos respeitando o mínimo de cada item (substitui descontos dos itens); nos serviços sem limite | Desconto geral rateado na API, proporcional, sobra no último; não substitui o do item | Regra de rateio diferente | DIF |
| D5 | Desconto por marca/grupo (017.75) | Não existe | (e no desktop não funciona por marca: DEF-D) | FALTA (baixa) |
| D6 | Troca de forma de pagamento recalcula descontos (017.40 pergunta) | Não | | DIF |
| D7 | Total líquido do item editável com 017.48 | Não | | FALTA (baixa) |
| D8 | Acréscimo só embutido no preço (cliente/forma) | "Adicional financeiro" e "Outras despesas" no cabeçalho | | WEB+ |
| D9 | — | Editar um item zera o desconto dele; mudar o desconto geral não dispara recálculo e gera 422 de parcelas | | DEF-W |

### 2.6 Impostos

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| T1 | Cálculo no formulário (`RecalcTributos`, 3328; `TImpostosPedido`); IRRF/INSS por `ZCAD_PARAIRRF`/`INSS` fixos | Cálculo único na API (`POST /fiscal/impostos`), recalculado na gravação dentro da transação | Referência é a NF do desktop (decisões fiscais) | WEB+ |
| T2 | Menus para **alterar a tributação por item** (ICMS, IPI/II, ISSQN, COFINS, IBS/CBS, selecionado/todos) | Não existe; só a caixa "Tributos" e retenções | Ajuste manual impossível na web | DIF (confirmar se deve existir) |
| T3 | Destacar itens com ST (`DESTACAR_ITENS_ST_VENDA`); "Visualizar cálculo DIFAL" | Detalhe dos impostos por item no menu "Impostos"; avisos do cálculo | | DIF |
| T4 | Transação: não é campo do orçamento no desktop (vem na nota) | Transação do parâmetro ou escolhida; obrigatória para finalizar | | WEB+ |

### 2.7 Frete e transportadora

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| F1 | Modalidade inicial do cliente ou `ZCAD_FILIALFRETE` (co.pas 7516-7530) | Do cliente; `FRETE` da empresa lido e **não aplicado** | | DIF |
| F2 | Transportadora do cliente; `TRANSPORTADOR_VENDA_OBRIGATORIO`; transportadora com "sem frete" recusada (MSG_061) | Igual na API (par:181) | Conferir MSG_061 | — |
| F3 | **Cotação de frete** Datafrete/Frenet/SSW/Correios (embalagem, cubagem, dimensões), `VALOR_FRETE_CONSULTA_API` preenche o valor; log se o usuário mudou | Não existe | | FALTA |
| F4 | Conta corrente do vendedor obriga FOB (`validarFreteContaCorrenteVendedor`) | Não existe | | FALTA (se usado) |
| F5 | Veículo, reboques, volumes, peso, espécie, marca | Iguais | — | — |
| F6 | Previsão de viagens (`PREVISAO_VIAGENS`) | Não existe | | FALTA (baixa) |

### 2.8 Pagamento e parcelas

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| G1 | Forma de pagamento personalizada (código 0) com nº de parcelas, 1ª parcela e intervalo editáveis, exige 017.29; sem forma pergunta se segue "PERSONALIZADA" (MSG_075) | Forma obrigatória; parcelas só pela forma | Não dá para negociar "3x a 28/56/84" sem cadastrar forma | **FALTA** |
| G2 | Vencimento por intervalo **ou dia fixo do mês**; data base = cadastro ou previsão de entrega; dia padrão do cliente | Só intervalo a partir de hoje | | DIF |
| G3 | Condições de parcelamento (aba Condições), simulador de parcelas, parcelas de serviço separadas | Não existem | | FALTA |
| G4 | Formas restritas às do cliente sem 017.51; `TIPO_PGTO_FILIAL_ORCAMENTO` | Sem restrição | | FALTA |
| G5 | `COBRANCA_FRETE` (frete/impostos na 1ª parcela) | Igual (`hfs.js:790`) | — | — |
| G6 | Soma ≠ total: pergunta e recalcula | API recusa (422) e pede para gerar de novo | | DIF (aceitável) |
| G7 | Tipo de recebimento obrigatório em toda parcela; padrão do cliente ou `REC_PADRAO` | Tipo por parcela; o padrão do cliente **se perde** (`sales_new.js:250`) | | DEF-W |
| G8 | Link de pagamento (XKEY Pagamentos/Increazy) na consulta | Não existe | | FALTA |
| G9 | Mesmos dados gravados em `par_orca`; recusa parcela faturada | Igual, com trava de faturado | | WEB+ |

### 2.9 Situação e aprovação

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| S1 | Gravar mantém sempre **EA**; finalizar é ação separada (caixa "Finalizar" com 017.11 chama `FuncaoFinalizarOrc` depois de fechar) | "Salvar e finalizar" grava já AI (017.11), botão oculto sem a permissão | Mesmo efeito | — |
| S2 | **Finalização confere**: setor, bloqueio do cliente (momento R), quantidade e valor zero (`VALIDAR_ITENS_VALOR_ZERO_PEDIDO`), conta corrente (019.34), 017.21, **validade vencida só com 017.67**, estoque (`ESTOQUE_ZERADO`, `CONVERTER_PEDIDO_ESTOQUE_ZERADO`), custo zero, margem mínima (017.38), preço mínimo (017.14), desconto acima do máximo (017.30), balanço aberto, anexo obrigatório | "Salvar e finalizar" confere transação e parcelas; "Aprovar" da visualização confere só a situação e se há itens (`pedido_venda.js:421`) | Quase nenhuma trava da finalização | **FALTA** |
| S3 | Na finalização: `STATUS` = `STATUS_PEDIDO_ORCAMENTO_PEDIDO`, `PREVISAO_ENTREGA` por `DIAS_PREVISAO_ENTREGA`, separação automática (`SEPAR_AUTO_VENDA`), divide por setor de estoque (`SETOR_ESTOQUE_PRODUTO_ORCAMENTO`), pendências de integração (SAX Web, Mercos, Wapstore, Protheus...), aviso ao vendedor, histórico | Só muda situação e datas | | **FALTA** |
| S4 | Situação AP quando há item reprovado | Sempre AI (não há situação por item) | | DIF |
| S5 | "Aprovar"/"Não aprovar" (017.26, situação NA ↔ EA) e "Solicitar aprovação" (017.81, status da empresa) | Não existem para orçamento (017.26 só no contrato) | | FALTA |
| S6 | Reprovar, estornar, cancelar | Iguais, com motivo e auditoria | — | — |
| S7 | Alteração simultânea por `ULTIMA_ATUALIZACAO` (MSG_053) | Campo `versao`, 409 | Equivalente | — |
| S8 | — | Auditoria campo a campo e `log_status` | | WEB+ |

### 2.10 Permissões

| Código | Desktop | SAX Web | Grav. |
|---|---|---|---|
| 017.05 / 017.06 / 017.11 / 019.05 | Novo, alterar, finalizar, alterar pedido | Iguais (front e API) | — |
| 001.18 | Restringe clientes do vendedor | Não aplicada no orçamento | **FALTA** |
| 017.13 | Ver de outros vendedores | Só na leitura; na inclusão pode gravar para outro vendedor e depois não abrir (leitura do código) | DIF |
| 017.14 | Abaixo do mínimo / libera por senha | Não usada | FALTA |
| 017.21 | Liberar venda (cliente bloqueado) | Não usada | FALTA |
| 017.29 | Forma personalizada | Não usada | FALTA |
| 017.36 | Trocar tabela | Não usada (só padronizados) | FALTA |
| 017.48 / 017.61 / 017.65 | Total líquido / unitário / unidade | Não usadas (unitário livre) | FALTA |
| 017.51 | Formas além das do cliente | Não usada | FALTA |
| 017.59 | Previsão por item | Não usada | FALTA (baixa) |
| 017.66 / 017.67 | Alterar validade / converter vencido | Não usadas | FALTA |
| 017.71 | Cliente com prazo expirado | Não usada | FALTA |
| 017.72 | Abaixo do custo | Usada (par:220) | — |
| 017.73 / 017.78 / 017.19 | Data / consumidor final / pronta-entrega | Não usadas | DIF |
| 017.75 / 017.76 / 017.41 / 017.16 / 017.39 | Desconto por marca, margem, rentabilidade, custo | Não usadas (web não mostra custo nem margem) | FALTA (baixa) |
| 017.26 / 017.81 | Aprovar/não aprovar, solicitar aprovação | Não usadas no orçamento | FALTA |
| 050.08 | Vendedor × setor | Não usada | FALTA |
| 017.08 / 019.07 | Relatórios | Impressão e e-mail pelos endpoints antigos não conferem | DEF-W |

### 2.11 Parâmetros

Lidos pelo desktop no formulário e **sem efeito na web** (sem contar os de contrato, editora e OS):

- Sistema (`principal.parametros`): `VENDEDOR_PRINC`, `VENDEDOR_SEC`, `FILIAL_PADRAO_ORCA`, `EXIGIR_EMPRESA`,
  `TABELA_PRECO_UNICA_OBRIGATORIA`, `PRECO_CLI`, `MOSTRATPRECOCLI`, `PROM_DIRETA`, `APLICAR_DESCONTO_CLIENTE`,
  `ALTERAR_VALOR_UNITARIO_PRODUTO`, `DESCONTO_ACIMA_MAX_SUPERVISOR`, `AGRUPA_PRODUTOS_VENDA`,
  `VERIFICA_ESTOQ_GRAVAR_ORCAMENTO`, `QUANTIDADE_ZERO_ORCAMENTO` (decidido "só desktop"), `SETOR_ESTOQUE_PRODUTO_ORCAMENTO`,
  `SETOR_ESTOQU_FILIAL_SELECIONADA`, `INFORMAR_ENDERECO_CLIENTE_VENDA`, `INFORMAR_RASTREABILIDADE_VENDAS`,
  `INFORMAR_VOLUMES_VENDA`, `CALCULAR_PESO/VOLUME_CARACTERISTICA`, `VALOR_FRETE_CONSULTA_API`, `PREVISAO_VIAGENS`,
  `TIPO_PGTO_FILIAL_ORCAMENTO`, `VERIFICAR_PRAZOS_ORCAMENTOS_OS`, `BLOQUEAR_GRUPO`, `COMIS_ORC`, `BASE_COMIS`,
  `COMISSAO_VALOR_BRUTO_ITEM`, `LIMIT_COMIS`, `TIPO_PGTO_COMIS`, `INDICE`, `UTILIZA_MULTIPLAS_MOEDAS`,
  `CALCULO_MARGEM_PRODUTO_VENDA`, `EXIBIR_CUSTO`, `EXIBIRPRECO/DESCONTO/PRECOMINIMO/PROMOCAOPRODUTOVENDA`,
  `EXIBIR_MARCA_PROD_ORCA`, `EXIBIR_UNIDADE_PRODUTO`, `DESTACAR_ITENS_ST_VENDA`, `CONS_CODBARRAS_PESQ_PROD`,
  `QTDE_CARAC_BAR`, `COD_PROD_VENDA`, `IMPRESSAO_DE_PEDIDO_AO_GRAVAR`, `IMPRESSAO_PADRAO_PEDIDO`,
  `EXIGIR_MIDIA` (só desktop no catálogo).
- Empresa (`principal.empresas`): `FRETE` (lido e não aplicado), `TIPOS_PROD_ORCA`, `BUSCAR_TAB`, `EDITAR_VAL_UNIT`,
  `GRADE`, `AVISO_GARANTIA`, `PROJETO_OBRIGATORIO`, `ATIVIDADE_OBRIGATORIA`, `EXIGIR_MIDIA`, `VEIC_ORC`,
  `CCV_*` (conta corrente do vendedor), `STATUS_PEDIDO_ORCAMENTO_PEDIDO`, `STATUS_SOLICITACAO_APROVACAO_ID`,
  `RELATORIO_ORCAMENTO_ANEXO_EMAIL`.
- Na finalização (fgo.pas): `ESTOQUE_ZERADO`, `CONVERTER_PEDIDO_ESTOQUE_ZERADO`, `CUSTO_ZERADO`, `MARGEM_MIN`,
  `VALIDAR_ITENS_VALOR_ZERO_PEDIDO`, `CHEC_BALANCO_CONVERTER_PEDIDO`, `SEPAR_AUTO_VENDA`, `DIAS_PREVISAO_ENTREGA`.

Aplicados nos dois lados: `TIPO_PEDIDO_PADRAO_ID`, `TIPO_PEDIDO_OBRIGATORIO`, `EXIGIR_CONTATO`, `EXIGIR_ID_INTERNA`,
`REPET_IDINTERNA`, `TRANSPORTADOR_VENDA_OBRIGATORIO`, `PERMITIR_VENDA_ABAIXO_CUSTO`, `VERIFICA_ORCAMENTO_ABERTO`,
`COPIAR_OBS_CLIENTE_NO_ORCAMENTO`, `DIAS_VALIDADE_ORCAMENTO`, `CENTRO_CUSTO_OBRIGATORIO`, `REC_PADRAO`,
`TABELA_PRECO_PADRAO_ID`, `VER_CLIENTE_INATIVO`, `VER_INATIVO`, `VER_REPETIDO`, `UNIT_ZERADO`, `COBRANCA_FRETE`,
casas decimais.

**Web a mais:** `OBSERVACOES` da empresa (observação padrão), `empresa_parametros.transacao_venda`, `parametro_campos`.

### 2.12 Validações ao gravar

| Validação | Desktop | Web |
|---|---|---|
| Cliente, vendedor, setor, itens | Sim (MSG_054/055/056/065) | Sim (front e API) |
| Empresa | Pode ser "Qualquer" | Obrigatória |
| Forma de pagamento | Pergunta "personalizada" | Obrigatória (exceto OS/contrato) |
| Tipo de recebimento em todas as parcelas | Sim (MSG_076) | Tipo inexistente recusado |
| Parcelas × total | Pergunta e recalcula | 422 |
| Unidade em todos os itens | MSG_112 | API escolhe a padrão |
| Intermediador conforme presença | `validarIntermediario` | Sim (front) |
| Veículo obrigatório (`VEIC_ORC`) | MSG_064 | Não |
| Projeto/atividade/mídia/cliente financeiro | Por parâmetro | Não |
| Estoque | Inclusão, por parâmetro | Não |
| Bloqueio/crédito do cliente | Sim | Não |
| Conta corrente do vendedor (saldo negativo, FOB) | Sim | Não |
| Desconto máximo | Pelo mínimo do item | Global, recusa |
| Abaixo do custo, unitário zero, Id. interna, contato, tipo de pedido, centro de custo, transportadora | Sim | Sim |
| Transação para finalizar | Não existe | Sim |

### 2.13 Impressão e envio

| # | Desktop | SAX Web | Diferença | Grav. |
|---|---|---|---|---|
| E1 | Imprimir ao gravar (`IMPRESSAO_DE_PEDIDO_AO_GRAVAR`, modelo `IMPRESSAO_PADRAO_PEDIDO`) | Não imprime ao gravar | | FALTA |
| E2 | Modelos HTML, matricial, texto, 80 colunas, relatório padrão (FastReport) | "Imprimir pelo modelo do desktop" (depende do serviço do desktop) e "Imprimir com modelo (PDF)" (modelos de documentos) | | DIF / WEB+ |
| E3 | Enviar por e-mail com relatório anexo (`RELATORIO_ORCAMENTO_ANEXO_EMAIL`) e WhatsApp (`TFrmEnvioOrcamentoPedidoWhatsApp`) | E-mail pelo endpoint antigo `/pedido/enviar_email` (sem permissão nem visibilidade) e WhatsApp (wa.me ou fila do XKEYchat com PDF) | | DIF + DEF-W |
| E4 | Link de pagamento, assinatura eletrônica, QR code/hash do SAX Web | Assinatura só no contrato; link público `sales/view/:hash` exige login no front | | FALTA |

### 2.14 Outros

| # | Desktop | SAX Web | Grav. |
|---|---|---|---|
| O1 | **Comissão** gerada ao gravar: `vend_orca` (vários vendedores/indicações, aba F3) e `comis_gerorca` (cálculo automático com `COMIS_ORC`; editar com 017.23/017.35) | **Não grava `vend_orca` nem comissão** (só na troca de vendedor, 019.37) | **FALTA — afeta relatórios de comissão de orçamentos lançados pela web** |
| O2 | Anexos (017.77/019.38) | Não existem no orçamento | FALTA |
| O3 | Observações 1 e 2 + histórico de observações | Iguais + observações internas pela visualização | — |
| O4 | Duplicar (017.12) com opções/adendo | Duplicar pela API (017.12, `DESABILITAR_DUPLICAR_ORCA`) | — |
| O5 | Custo, margem e análise de rentabilidade (017.16/017.76/017.41) | Não mostra | FALTA |
| O6 | Check-lists, ambientes, equipamentos (OS) | Só na OS | — |
| O7 | Integrações ao gravar (Wapstore, Mercos, QR do SAX Web) | Não | DIF |
| O8 | — | Celular (`m_budget.php`, leitor de código de barras), auditoria, edição concorrente segura | WEB+ |

---

## 3. O que um vendedor sentiria — prioridade

1. **Preço diferente do desktop para o mesmo cliente**: a web não aplica desconto/acréscimo/fator do cliente, desconto
   do produto para o cliente, acréscimo/desconto da forma, promoção, índice (L9, P2, P4, D3).
2. **Desconto máximo de outra fonte**: web usa um único % global; o desktop usa o do produto/tabela ou o da forma
   (D1, D2). Sem liberação por supervisor.
3. **Preço livre e sem mínimo**: altera o unitário sem 017.61 e vende abaixo do preço mínimo (P5, P6).
4. **Cliente bloqueado / sem crédito / com títulos vencidos passa** e vira pedido (L3, S2). Vendedor também lança para
   cliente de outro vendedor (L1).
5. **Comissão não gerada** e um só vendedor (O1).
6. **Unidade de venda**: não escolhe caixa/fardo (I2).
7. **Pagamento negociado**: sem forma personalizada, dia fixo, data base, condições (G1–G3).
8. **Validade**: não vê nem altera, e aprova orçamento vencido (C3, S2).
9. **Aprovar sem as travas da finalização** e sem status/previsão/separação automática (S2, S3).
10. **Estoque** não conferido (I10).
11. Defeitos da web que atrapalham já: desconto do item zerado ao editar, desconto geral sem recálculo, preço do
    serviço vazio, complemento do serviço apagado, tipo de recebimento padrão perdido (D9, I15, I16, G7).
12. Menores: cotação de frete por API, endereço de entrega, complemento/previsão/ordem de compra por item, imprimir ao
    gravar, link de pagamento, anexos, grades/lotes, "Não aprovar"/"Solicitar aprovação".

## 4. Defeitos do desktop que a web não deve copiar

1. Supervisor que responde "Não" ao estoque insuficiente grava mesmo assim (co.pas 39897, 39950).
2. Estoque só conferido na inclusão (39891).
3. Recalcular parcelas chama a gravação de novo sem `exit` (17295-17299): grava duas vezes, logs duplicados.
4. Código do registro novo obtido por `SELECT ... ORDER BY CODIGO DESC` (18427), sujeito a corrida.
5. `lotes_series_orca` e `ref_orca` apagados na alteração e não regravados ali (18813, 18834) — a confirmar.
6. `UPDATE condicoes_orcamento WHERE orcamento = 0` pega condições de outros usuários (18965).
7. SQL concatenado com texto digitado (Id. interna, contato, observações, busca de produto).
8. Tipo de recebimento buscado pelo **nome** (17262, 19718).
9. Desconto em dobro no `RecalcularNEW` (11344-11428); `VAL_DESC` e `bbPROMOCAO` não zerados por linha.
10. Editar item do meio grava marca/grupo/peso/código do produto no cliente na última linha (36011, 36536).
11. Preço mínimo sem fator de unidade/índice; cálculo do mínimo diferente em cada rotina; `PRECO_MINIMO` zerado
    libera desconto ilimitado; `VAL_MIN` sem valor inicial.
12. Liberação do supervisor só oferecida quando o desconto possível é zero; basta o login ter 017.14.
13. Desconto por marca nunca aplicado (`uFrmDescontoProdutosOrcamento`, 68).
14. Desconto geral perde o resto após 2 passadas sem avisar.
15. Agrupar repetido soma 1 unidade, não a quantidade digitada.
16. `DESCONTO_ORCAMENTO` sem efeito; aprovar/reprovar item sem permissão (017.26 não usada no form).
17. Validade nunca conferida ao gravar.
18. Divisões por zero (margem com quantidade zero, frete/total).
19. `TImpostosPedido` com erros conhecidos de IPI/PIS/COFINS (ver `dominio-fiscal`) — a web já usa o serviço único.

## 5. Dúvidas para o usuário

1. **Preço**: a web deve aplicar desconto/acréscimo/fator do cliente, desconto do produto para o cliente, acréscimo e
   desconto da forma de pagamento e promoção exatamente como o desktop? Num serviço único de preço na API
   (`services/precos/`), reaproveitando as regras do cadastro de padronizados?
2. **Desconto máximo**: trocar o % global de `bloq_venda` pela regra do desktop (produto/tabela/unidade → forma de
   pagamento), com liberação por supervisor (017.14)? Ou manter o global?
3. **Preço mínimo e unitário**: conferir na gravação o preço mínimo (017.14) e exigir 017.61 para alterar o unitário?
4. **Bloqueio de cliente e crédito**: trazer `BloqueiaVenda` + regras de liberação (017.21) para a API — no orçamento
   (só aviso, como `ORC_FIM_MSG`/`ORC_FIM_BLOQ`) e na aprovação (bloqueio)?
5. **001.18**: restringir a busca/gravação de orçamento a clientes do vendedor?
6. **Comissão**: a gravação da web deve gerar `vend_orca`/`comis_gerorca` como o desktop (vários vendedores)?
7. **Aprovar na web**: deve passar pelas mesmas conferências e efeitos de `FuncaoFinalizarOrc` (validade 017.67,
   estoque, margem, status, previsão, separação automática, divisão por setor, integrações)?
8. **Validade**: mostrar e permitir alterar com 017.66?
9. **Pagamento**: forma personalizada (017.29), dia fixo do mês e data base — entram?
10. **Unidade de venda**: permitir escolher a unidade por item (017.65)?
11. **Tributação por item**: os menus de "Alterar tributação" do desktop devem existir na web, ou a regra fiscal
    (cadastro sempre manda) prevalece?
12. **"Não aprovar" (NA) e "Solicitar aprovação" (017.81)**: são usados pelos clientes?
13. Campos do desktop sem uso aparente na web (projeto, atividade, mídia, campanha, evento, cliente financeiro,
    grades, lotes, cotação de frete por API, conta corrente do vendedor): quais clientes usam? Dá para medir na base?
14. Corrigir já os defeitos da web (D9, I15, I16, G7, endpoints antigos de e-mail/impressão sem permissão) numa
    entrega à parte?
