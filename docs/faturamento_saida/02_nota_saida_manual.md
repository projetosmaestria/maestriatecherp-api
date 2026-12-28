# Faturamento de saída, etapa 2: nota de saída manual

- **Data:** levantamento e aprovação em 05/12/2026.
- **Pedido:** "pode começar o levantamento da etapa 2, sem chamado". Na aprovação, só as perguntas foram respondidas: "A - sim, B - pode fazer agora a exportação também, C - Sim, D - Deve seguir a configuração da série para a numeração". As decisões 1 a 21 ficam aprovadas como recomendadas, com a exportação incluída no escopo (decisão 1).
- **Fontes:**
  - desktop `../newsax` (ramo develop), em especial `Forms And Units/VENDAS/NF.pas` (`TForm_NF`, gravação `btnGravarClick` l. 28372-36081), `NF.dfm`, `_Shared/DADOS.pas` (exclusão) e `Resources/Permissoes/PERMISSOES.xml`;
  - base de testes consultada só para leitura.
- **Etapa anterior:** etapa 1 (faturar pedido, `docs/faturamento_saida/01_faturar_pedido.md`, PR api #66). A etapa 2 sai do mesmo ramo.

## Resumo

A nota de saída sem pedido é gravada pela API em `POST /faturamentos/saida`, com prévia (totais, impostos, parcelas e validações sem gravar) em `POST /faturamentos/saida/previa`. A gravação usa o mesmo núcleo do faturar pedido, numa transação só. A tela é um formulário único no padrão. A nota gravada continua sendo consultada, alterada, transmitida e excluída no Gerenciador de faturamentos.

## Como o desktop faz

### Tela

O formulário `TForm_NF` serve para entrada e saída; o menu de Vendas abre na saída.

- **Cabeçalho:** montado na ordem Empresa → Transação → Série, e cada troca zera a tela.
- **Transação:** decide o tipo de nota, se o destinatário é cliente ou fornecedor, as abas visíveis, o financeiro, o estoque e a comissão.
- **Série:** decide o modelo e a numeração.
- **Abas e menus:** 16 abas e 66 itens de menu de contexto (49 nos produtos, 13 nos serviços e 4 nas parcelas).
- **Parâmetros e permissões:** a tela lê cerca de 95 parâmetros e usa as funções 01 a 23 da permissão 031.
- **Depois de gravar:** transmissão, impressão e boletos, com pergunta ou automáticos pela transação.

### Gravação

Tabelas gravadas:

- `cad_nf`, `mvto_produtos`, `mvto_servicos`, `mvto_tributos`, estoque e lotes;
- `ct_receb` (contas a pagar com rateio quando o destinatário é fornecedor);
- `vend_nf`, `comis_nf`;
- `fatur_refer`, `dados_exportacao`, `di_fatur`/`adic_fatur`;
- datas de compra do cliente e pendências de integração.

### Exportação

Considera-se exportação o destinatário com UF `EX`.

- **CFOP:** os itens recebem CFOP 7.xxx (`NF.pas` l. 3513 e 13660).
- **Local e UF de embarque:** aparecem só na exportação (l. 13455 e 16431). São obrigatórios (l. 29393) e ficam gravados em `dados_exportacao` (`FATUR` único, `LOCAL_EMBARQUE`, `UF_EMBARQUE`; l. 31171). A UF sugerida é a da empresa.
- **Drawback:** número do ato concessório por item, só nos CFOPs 7.127 e 7.211 (menu, l. 7755), gravado em `mvto_produtos.CODIGO_DRAWBACK` (l. 31420).
- **Moeda:** com `UTILIZA_MULTIPLAS_MOEDAS = 'S'`, a nota grava `ID_MOEDA` e `INDICE_MOEDA` (l. 20407 e 57967).

Na API, o cálculo de impostos já trata o exterior: o contexto marca a `exportacao` e há regras de CFOP, IPI e PIS/COFINS para o exterior. A transmissão é a do SAX legado, que lê o que estiver gravado.

### Defeitos do desktop

- A transação abre janelas no meio da gravação (liberação de venda, baixa, guia de ST).
- Comissões, conta corrente do vendedor e crédito são gravados depois do commit, fora da transação.
- O número é escolhido sem trava.
- O SQL é concatenado e os erros de gravação são engolidos.
- Há quatro comparações erradas:
  - o produto errado é passado ao corretor de estoque;
  - um teste de unidade nunca dispara;
  - o preço e o custo da nota devolvida nunca são aplicados;
  - o setor do cabeçalho é gravado nos lotes.
- A exclusão não usa transação e não desmarca a nota de origem da devolução.

### Base de testes (saídas manuais 2025-2026)

1.713 notas válidas:

- **Por modelo:** 1.192 NF-e, 510 NFS-e e 11 não fiscais.
- **Por natureza:** cerca de 928 remessas, 194 retornos, 47 devoluções de compra, 25 vendas e 2 exportações (12 linhas em `dados_exportacao` no total; nenhum drawback).
- **Destinatário fornecedor:** 305 notas.
- **Recursos usados:**
  - 235 notas com referenciada;
  - 949 com volumes;
  - 78 com transportadora;
  - 562 com títulos.
- **Sem uso:** ST, DIFAL, FCP, lotes, DI, combustível, veículos, transferência, complementar e impostos digitados.
- **Número repetido:** só na série não fiscal com `REPETIR`.

## Decisões aprovadas (05/12/2026)

1. **Escopo:**
   - modelos 55, 99 e não fiscal;
   - transações V, O, D e L;
   - destinatário cliente ou fornecedor;
   - **exportação incluída** (resposta B): local e UF de embarque obrigatórios em `dados_exportacao`, drawback por item nos CFOPs 7.127/7.211, moeda com `UTILIZA_MULTIPLAS_MOEDAS`.

   Ficam para depois: transferência, permuta, CT-e, NFC-e/SAT, modelos 21/22/66, importação com DI, venda ambulante e distribuição de quantidades.
2. **Endpoints e núcleo comum:**
   - endpoints `POST /faturamentos/saida` e `POST /faturamentos/saida/previa`;
   - títulos a receber, crédito, vendedores, comissões e datas de compra saem do faturar pedido para o núcleo comum, e o faturar pedido passa a usá-lo.
3. **Tudo ou nada:** uma transação só, comissões incluídas. A transmissão fica fora dela. `ERRO_GRAV = 'N'`.
4. **Numeração (resposta D):**
   - segue a configuração da série (`NUM_AUTO`, `REPETIR`) pelo `numeroDaSerie` do núcleo, com a série travada;
   - número repetido responde 409, salvo série com `REPETIR`;
   - **a nota de entrada passa a usar a mesma rotina**: hoje ela faz `ULT_NF + 1` e ignora a configuração.
5. **Destinatário fornecedor (resposta A):** o financeiro vira contas a pagar com rateio, como no desktop, reaproveitando o da nota de entrada.
6. **Impostos:**
   - pelo serviço único de tributação;
   - alterar imposto de item exige 033.19;
   - na complementar, os valores são digitados;
   - **teste dourado** (resposta C): recalcular 30 notas manuais reais da base de testes, só leitura, e comparar com o que o desktop gravou.
7. **Validações:** respostas 422 com a lista completa.
   - **Cadastros:** cadastros ativos e obrigatórios por parâmetro.
   - **Itens:** CFOP, valor zero, preço abaixo do mínimo e do custo, custo zero.
   - **Estoque:** estoque disponível, balanço e corretor de estoque abertos, lote.
   - **Transporte:** transportadora e volumes conforme o frete.
   - **Parcelas:** soma das parcelas.
   - **Referenciada:** obrigatória na devolução e na complementar.
   - **Exportação:** local e UF de embarque obrigatórios.
   - **Transação que exige pedido ou integração:** recusada.

   O balanço passa a ser conferido também na nota de entrada e no faturar pedido.
8. **Crédito:** a mesma conferência do faturar pedido. Libera quem tem 031.08 (ou é supervisor), com registro na auditoria.
9. **Permissões:** conferidas na API, sem código novo.
   - **Lista:** 031.01/.02/.03/.06/.07/.08/.11/.13/.14/.15/.19/.21/.22, 033.19, 115.21 e 115.22.
   - **No front:** a 031 completa, a 033.03 e a 033.08 entram em `permissoes_grupos()`.
10. **Preço e desconto:**
    - preço pelo mesmo cálculo de preço do orçamento e do pedido da web;
    - desconto por item ou geral, rateado.
11. **Devolução:**
    - os itens vêm da origem, com o saldo que ainda pode ser devolvido;
    - a origem fica marcada `DEVOLVIDA`;
    - o financeiro segue `TRAN_CREDITO`;
    - a exclusão desmarca a origem.
12. **Referenciada:** notas do SAX. A chave de nota externa (`nf_antiga`) fica para depois.
13. **Transporte e volumes:**
    - transportadora, frete, placa e volumes;
    - rateio de frete, seguro e despesas;
    - composição de outras despesas como na entrada.
14. **Parcelas:**
    - pela forma de pagamento ou pela condição;
    - editáveis conforme 031.02/.11/.19/.21;
    - responsável financeiro com 031.14;
    - ratear com 115.21.
15. **Vendedores e comissões:**
    - vendedor inicial pelo parâmetro e pelo cliente; troca com 031.03;
    - comissões pelo motor existente, dentro da transação.
16. **Estoque e lotes:**
    - pela rotina única, com o setor do item, inclusive nos lotes;
    - rastreabilidade com `INFORMAR_RASTREABILIDADE_VENDAS`.
17. **Exclusão:** a do Gerenciador passa a rodar em transação e:
    - cobre as tabelas novas (`fatur_refer`, `dados_exportacao`, observações, rastreabilidade);
    - desfaz `DEVOLVIDA` na origem.
18. **Tela:** formulário único com cards.
    - **Cards:** cabeçalho, Produtos, Serviços, Referenciadas, Transporte, Exportação, Parcelas, Vendedores, Totais e Observações.
    - **Ações por item:** as do menu do desktop que fazem sentido, incluindo drawback.
    - **Depois de gravar:** "Transmitir agora" e "Abrir a nota".
    - **Cartão "Nota de Saída":** com o atalho "Faturar um pedido".
    - **Celular:** 390 px.
19. **Para depois:** baixa na gravação, boletos, e-mail/WhatsApp, GNRE, recuperação de ST, conta corrente do vendedor, sucata, lote de montagem e solicitação de compra automática.
20. **Parâmetros:** os aplicados entram no catálogo, no nível do desktop; os que só valem no desktop entram com essa explicação.
21. **Defeitos do desktop:** não serão copiados os defeitos acima, nem estes dois:
    - mídia, campanha e evento "obrigatórios" que nunca bloqueiam;
    - responsável financeiro numerado por `MAX+1` sem trava.

## Entregas

- **2a.** API: núcleo de saída, nota manual (V/O/D/L e exportação), numeração da entrada alinhada, validações, permissões, exclusão ampliada, teste dourado, testes jest e este documento.
- **2b.** Web: formulário, ações por item, cartão "Nota de Saída", celular, post da wiki, novidade e artefato.
- **2c.** Aplicativo, se for pedido.

## Pendências

### Etapa 2a (API) — entregue em 05/12/2026

Rotas: `POST /faturamentos/saida/previa` e `POST /faturamentos/saida` (serviço `services/vendas/nota_saida/`, núcleo comum em `services/vendas/nota_saida_nucleo/`, usado também pelo faturar pedido). A exclusão (`DELETE /faturamentos/:id`) passou a desfazer a devolução na nota de origem, estornar o crédito do fornecedor (histórico do desktop) e excluir o crédito do cliente pelo serviço do crédito (409 se já usado numa baixa).

**Parâmetros que a nota manual lê** (todos no catálogo, assunto Faturamentos, salvo indicação):

| Nível | Parâmetro | Onde age |
|---|---|---|
| Sistema | `BLOQUEAR_GRUPO` (novo no catálogo) | crédito: bloqueio pelo grupo/rede do cliente |
| Sistema | `ATIVAR_TETO_GASTOS` | contas a pagar geradas pela nota (115.22) |
| Sistema | `ATUALIZA_DATA_COMPRA_REDE_GRUPO` | data da última compra do grupo do cliente |
| Sistema (Recebimentos) | `UTILIZA_MULTIPLAS_MOEDAS` | moeda e índice da nota |
| Empresa | `FATURAR_ITENS_VALOR_ZERO` | item com preço zero |
| Empresa | `CUSTO_ZERADO` (novo) | item sem custo: bloqueia ou só avisa |
| Empresa | `PERMITIR_VENDA_ABAIXO_CUSTO` | venda abaixo do custo (ou 031.22) |
| Empresa | `ESTOQUE_ZERADO`, `INFORMAR_RASTREABILIDADE_VENDAS` | saldo e lotes/séries |
| Empresa | `COBRANCA_FRETE` | repartição do frete nas parcelas |
| Empresa | `TRANSPORTADOR_VENDA_OBRIGATORIO` | transportadora obrigatória |
| Empresa | `VENDEDOR_PRINC` | vendedor inicial |
| Empresa | `CENTRO_CUSTO_OBRIGATORIO`, `PROJETO_OBRIGATORIO`, `ATIVIDADE_OBRIGATORIA` | cadastros obrigatórios |
| Empresa | `VER_REPETIDO` | produto repetido na nota |
| Empresa (Vendas) | `EXIGIR_MIDIA` | ajuda revista: não é exigido na nota manual (decisão 21) |
| Empresa | `SOLICITA_CONFIRMACAO_VENDA` (novo) | só no desktop |

**Teste dourado (só leitura, engepad):** 30 saídas manuais de 2025-2026 (sem pedido, não canceladas), escolhidas entre 43 combinações de transação, CFOP, destinatário, devolução e impostos digitados, recalculadas pela gravação dos tributos com as gravações capturadas (nada foi escrito). Resultado: 25 iguais, 5 diferentes, 0 erros.

- 3 notas (CST PIS/COFINS 08 ou 99, alíquota zero): só a base de PIS/COFINS difere (o desktop grava a base em umas e zero em outras); o valor do imposto é zero nos dois.
- Nota de devolução com regra própria de PIS/COFINS (CST 99, alíquota zero): a API copia as regras do item da nota de origem e calcula PIS 7,01 e COFINS 32,30; o desktop manteve a regra do item. A decidir com o fiscal qual prevalece.
- Nota de devolução digitada com "somar IPI na base do ICMS na devolução" = S: a API soma o IPI (236,07) na base do ICMS; o desktop não somou. Por isso a base do PIS/COFINS (sem o ICMS) também difere. A conferir com o fiscal.

As duas últimas estão no cálculo comum (`services/fiscal/tributacao`), não na nota manual, e valem também para o faturar pedido e a entrada.

**Impacto:** a nota de entrada passou a numerar pela série. Com série de número digitado (NUM_AUTO 3), o número da nota é obrigatório (422). A tela de nota de entrada da web e o aplicativo ainda não enviam o número.

**Faltam:** a tela da web (etapa 2b), o aplicativo, o post da wiki, a novidade e o artefato.

### Ajuste de 20/12/2026 (testes no demo)

- **Moeda nos títulos a receber:** a nota (manual ou pelo pedido) em moeda estrangeira gravava só a moeda no título. Agora grava também o índice (cotação) e o valor convertido (valor ÷ índice), como o desktop (`FuncoesVendas.pas` l. 8345-8359). Sem índice, os dois ficam nulos. O contas a pagar (destinatário fornecedor) continua sem moeda, como a nota de entrada da web.
- **Conferido no demo pela API:** serviços (série SV), produto com lote, devolução de compra a fornecedor com contas a pagar e rateio (e a exclusão desfazendo a devolução e o rateio), complementar com nota referenciada (sem estoque), exportação com moeda e cliente com venda bloqueada (409 sem a 031.08; liberada pelo supervisor com o aviso na nota).

## Composição padrão dos produtos (23/12/2026)

Decisão 9: automática e sem telas (`services/vendas/nota_saida/composicao.js`).

- **O que grava:** para cada item com estrutura (`com_prod`), os componentes do primeiro nível em `comp_nf` (`SEQUENCIA` = item da nota), com a quantidade da estrutura × a do item na unidade base, em 6 casas, como o `NF.pas`. A perda não entra.
- **Para que serve:** registro lido pelos relatórios do desktop (notas fiscais e projetos). Não movimenta o estoque dos componentes nem cria lote de montagem.
- **Quem não grava:** complementar (só valores), nota de débito e SAX PDV. O faturamento de pedido também não grava ainda (no desktop, o item em produção usa a `comp_orca` do pedido).
- **Exclusão da nota:** apaga a `comp_nf` junto. Antes, a tabela era tratada como "nota complementar" e impedia excluir qualquer nota com produto composto, inclusive as do desktop.
- **Fora desta etapa:** ver ou trocar a composição do item (017.34) e separar a composição (montagem no faturamento, `MONT_FATUR`).

## Serviços: tributos, CFOP e custo digitados (23/12/2026)

Primeira entrega das ações do menu do desktop que faltavam na nota de saída (`NF.pas`: tributação do ISSQN e do Cofins, CFOP e custo do serviço).

- **Corpo:** `servicos[].cfop`, `servicos[].custo_unitario`, `servicos[].tributos` com `iss` (`aliquota`, `reter`, `percentual_base`) e `pis_cofins` (`cst_pis`, `aliquota_pis`, `cst_cofins`, `aliquota_cofins`, `aliquota_csll`, `reter`, `totaliza_em_csll`), e `subtrair_iss_retido` na nota.
- **Grupos independentes:** o grupo informado fica no lugar da regra fiscal e grava a regra 0; o outro continua pela regra. O item da lista de serviço, a tributação do município e o valor mínimo de retenção continuam os da regra.
- **Permissões:** 033.19 nos tributos (dispensada quando a transação tem `TRANSF_IMPOSTOS = 'S'`, como nos produtos) e 031.15 no custo. Transação que não calcula tributos recusa os digitados (422).
- **Alíquotas:** até 2 casas decimais, o que `mvto_servicos` guarda.
- **ISS retido:** só sai do total e das parcelas com `subtrair_iss_retido: 'S'` (`cad_nf.SUBTR_ISSQN`, padrão N, como no desktop). Antes, a prévia descontava e a gravação não.
- **Dados da NFS-e:** a gravação passa a preencher em `cad_nf` o item da lista de serviço, a tributação do município, o responsável pela retenção e a situação do ISS. Sem item na regra de ISS, vale o do cadastro do serviço; o que faltar na série de NFS-e volta em `avisos`.
- **IBS/CBS:** só consulta, pela regra.
- **Limites:** `percentual_base` não tem coluna em `mvto_servicos` (o desktop também não guarda): fica gravada a base já calculada. O recálculo do Espelho fiscal volta a usar as regras nos serviços.
- **Defeito do desktop não copiado:** "PIS/COFINS de todos" altera só a linha atual; na web, "Aplicar a todos" vale para todos.

## Etapa dos produtos e parcelas (23/12/2026)

Ações em vários itens da tela de nota de saída, no lugar das 15 ações do menu dos produtos e das parcelas do desktop (`NF.pas`).

- **Seleção:** a grade tem caixa de seleção; o botão "Aplicar a todos" vira "Aplicar aos marcados".
- **Unidade de medida:** no item ou em lote (menor número de itens, número de itens igual a 1, padrão de entrada, padrão de saída). Converte quantidade, preço, desconto e custo; o preço calculado é refeito na unidade nova; a distribuição em lotes é refeita. O item sem a unidade pedida, ou que ficaria com quantidade quebrada numa unidade não fracionável, fica como estava e aparece no aviso (o desktop apagava a unidade dele).
- **CFOP, ordem de compra (xPed) e drawback** em lote. O drawback só aparece na nota de exportação e só vale nos CFOPs 7.127 e 7.211.
- **Tributos por grupo (033.19):** `produtos[].tributos.grupos = { origem, icms, ipi, pis_cofins }`. Só o grupo digitado troca a regra (código da regra fica zerado nele); DIFAL, FCP, CFOP e IBS/CBS continuam pela regra. "Voltar à regra fiscal" desfaz. A origem digitada muda a alíquota interestadual do DIFAL (4% nas origens 1, 2, 3 e 8), mas não a alíquota do ICMS do item. Num item sem regra de ICMS, digitar só a origem não cria um CST.
- **Cálculo do DIFAL:** consulta com a conta da prévia (`itens[].difal`).
- **Histórico das parcelas:** `historico_parcelas = { "todas": "...", "1": "..." }`, até 500 caracteres. Vai para `ct_receb.HISTORICO` (ou o do contas a pagar); sem ele, valem as observações da nota. Fica fora de `parcelas[]` para não exigir a 031.19.

**Corrigido junto:** com a tabela de preços "A do cliente", a tela consultava o preço sem tabela e o item ficava "Sem preço na tabela"; o travessão e as aspas curvas digitados no histórico ou nas observações viravam um caractere de controle no título (`utils/latin1.js`).

**Demo:** `demo/dados/nota_saida_produtos.js` (transação 906, cliente Letícia Prado Martins, produtos 9101 a 9103).

## Situação do item e comissões (23/12/2026)

Ações "Situação" dos produtos e serviços e "Comissões" do menu do desktop (`NF.pas`).

- **Corpo:** `produtos[].situacao` e `servicos[].situacao`: `A` aprovado (padrão), `C` cortesia, `G` garantia, `D` repasse direto. Grava em `mvto_produtos.STATUS` e `mvto_servicos.STATUS`. Outra letra: 422.
- **Efeito pela transação:** `CUSTO_*` (cobra), `MOV_ESTOQUE_*_PROD` (tira do estoque) e `COMIS_*` (gera comissão), separados para produtos e serviços. A tela mostra o efeito de cada opção antes de aplicar (`situacoes` nas opções e `efeito_situacao` na prévia).
- **Item sem cobrança:** unitário e desconto zerados, sem imposto; fica fora do rateio do desconto geral e da conferência de custo e preço mínimo. Ao voltar a Aprovado, a tela devolve o preço que ele tinha.
- **Item sem estoque:** gravado pela rotina única com a transação sem movimento (`ENT_SAI = 'X'`); dispensa lotes e saldo.
- **Bloqueio de venda e crédito:** consideram só os itens aprovados. Nota sem nenhum item aprovado confere só o grupo do cliente (`soGrupo`), como o desktop.
- **"Faturar itens com valor zero" (empresa):** desligado, recusa também a cortesia e a garantia sem cobrança, como o desktop.
- **Em lote:** nos produtos marcados (ou em todos) e em todos os serviços. Trocar a transação refaz os valores pelas regras da nova.
- **Comissões:** calculadas na gravação, sem edição antes. A resposta traz `comissoes` (quantidade com valor) e a tela abre o Gerenciador de comissões filtrado pela nota (072.01).
- **Log:** as situações diferentes de Aprovado entram no histórico da nota.

**Não testado:** transmissão real à SEFAZ de NF-e com item de valor zero.

## Crédito presumido (23/12/2026)

Ações "Alterar Crédito Presumido" do produto e de todos os produtos (`NF.pas` l. 54702).

- **Corpo:** `produtos[].credito_presumido = { codigo, percentual, valor }`. Grava em `mvto_produtos` (`CODIGO_`, `PERCENTUAL_` e `VALOR_CREDITO_PRESUMIDO`), sem mudança de banco.
- **Uso:** grupo `gCred` da NF-e do item (transmissão do desktop) e C195/C197 do SPED Fiscal. Não muda os impostos nem o total.
- **Conferência (o desktop não faz):** código com 8 ou 10 letras e números, como o esquema da NF-e exige (`cCredPresumido`); percentual de 0 a 100; valor maior que zero. Senão, 422.
- **Valor digitado:** nada é calculado, como no desktop: a base depende do benefício. Em lote, todos recebem o mesmo valor, e a tela avisa.
- **SPED:** o C197 só aceita código de 10 caracteres; com 8, a geração avisa e deixa o item de fora.
- **Permissão:** nenhuma própria, como no desktop. **Log:** entra no histórico da nota.
- **Limite:** um crédito por item (o esquema aceita até 4, o banco guarda 1).

**Não testado:** transmissão real à SEFAZ com crédito presumido.

**Fora desta entrega:** ver a composição do item e separar a composição (decididas em 24/12/2026, abaixo).

## IBS/CBS digitado, rastreabilidade e composição (24/12/2026)

Levantamento das ações que ainda faltavam do menu do desktop (`NF.pas`), com nove decisões aprovadas em 24/12/2026:

| # | Ação do desktop | Decisão |
|---|---|---|
| 1 | IBS/CBS do produto | No item e nos marcados, com a janela da nota de entrada; 033.19 (dispensada com `TRANSF_IMPOSTOS = 'S'`); no histórico |
| 2 | IBS/CBS do serviço | O mesmo, gravando de fato (o desktop abre a tela e descarta o que foi digitado, l. 6603 a 6720) |
| 3 | Rastreabilidade | No item e nos marcados, também em produto sem controle de lote, com o parâmetro `INFORMAR_RASTREABILIDADE_VENDAS` ligado; em lote, cada item usa a própria quantidade |
| 4 | Rastreabilidade ao faturar pedido | A mesma janela |
| 5 | Dados do veículo por item | Segunda entrega, também ao faturar pedido |
| 6 | Composição do produto | Só mostra a que a nota grava sozinha (`comp_nf`), sem edição |
| 7 | Separar composição | Não se aplica |
| 8 | Excluir produtos padronizados | Não se aplica |
| 9 | Histórico da nota | Já atendido |

- **IBS/CBS:** `produtos[].ibscbs` e `servicos[].tributos.ibscbs` = `{ cst, classificacao, ibs_estadual, ibs_municipal, cbs }` (cada um com `aliquota`, `reducao`, `diferimento` e `devolucao`) e a tributação regular opcional. Troca só a regra do IBS/CBS; a base continua a do cálculo. Grava em `mvto_produtos_ibscbs` e `mvto_servico_ibscbs`. Transação que não calcula tributos recusa (422). "Voltar à regra fiscal" também desfaz.
- **Rastreabilidade:** `produtos[].rastreabilidade` (e `itens[].rastreabilidade` no faturar pedido) = `{ lote, quantidade?, fabricacao, validade }`. Lote com até 20 caracteres; sem quantidade, vale a do item; quantidade maior que a do item só avisa; validade anterior à fabricação é recusada. Fica no lugar da que sairia dos lotes do item e não muda o estoque.
- **Leitura:** `GET /faturamentos/:id` devolve `itens[].rastreabilidade` e `itens[].composicao` na nota de saída; `GET /faturamentos/saida/composicao/:produto` mostra os componentes antes de gravar.
- **Limite:** um lote de rastreabilidade por item, como o desktop.
- Sem mudança de banco.

**Não testado:** transmissão real à SEFAZ de NF-e com IBS/CBS ou rastreabilidade digitados.

## Dados do veículo por item (24/12/2026)

Decisão 5 da tabela acima. No desktop: `NF.pas` 5391 (menu do item) e 32609 (gravação), janela `uFrmDadosVeiculoMovimentoProduto`, tabela `mvto_produtos_dados_veiculo`; o XML (grupo `veicProd`) sai de `NFe.pas` 11245.

- **Corpo:** `produtos[].dados_veiculo` na nota manual e `itens[].dados_veiculo` no faturar pedido, com os 24 campos da tabela. Serviço: `services/financeiro/dados_veiculo_nfe.js`.
- **Conferência:** o leiaute da NF-e exige todos os campos do grupo e o desktop não conferia nada. São recusados (422): chassi sem 17 letras e números, anos sem 4 números, marca/modelo com letras, valores acima do tamanho do leiaute e chassi repetido na mesma nota. Só avisam: quantidade diferente de 1, ano do modelo anterior ao de fabricação e peso bruto menor que o líquido.
- **Sem valor de início:** tipo de veículo, espécie, combustível e cor DENATRAN precisam ser escolhidos. O desktop começava com reboque, álcool e amarela, e gravava a espécie sempre como passageiro, porque o campo não aparece na janela dele.
- **Em branco:** série, motor, pintura e números vão com zero, como no desktop.
- **Faturar pedido:** o botão "Dados do veículo" mostra a ação em cada produto; fica recolhido para não ocupar a lista de quem não vende veículo.
- **Leitura:** `GET /faturamentos/:id` devolve `itens[].dados_veiculo`; a visualização mostra o resumo e a janela de consulta. O chassi vai para o histórico da nota ou do pedido.
- Sem parâmetro, permissão nova ou mudança de banco.

**Defeitos do desktop na montagem do XML (`NFe.pas`), corrigidos no pull request 83 do newsax (24/12/2026, aguardando a revisão):** a condição do veículo é lida da condição do chassi (l. 11271), então "inacabado" e "semiacabado" não chegam à NF-e; a lotação e a restrição não são preenchidas no grupo.

**Não testado:** transmissão real à SEFAZ de NF-e com dados do veículo.
