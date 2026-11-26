# Veículos, Marcas e Modelos de veículos: finalização (19/11/2026)

Pedido: "finalizar" as três telas de Vendas > Cadastros (Veículos, Marcas de veículos e Modelos de veículos) no padrão
do SAX Web, com levantamento no desktop, revisão do banco, parâmetros, relatórios e as ações "Histórico" e "Ordem de
Serviço" do menu de contexto da consulta de veículos. O responsável autorizou levantar e fazer direto, sem a rodada de
aprovação das decisões; as escolhas abaixo ficam registradas para revisão.

Fontes: desktop `../newsax` (ramo develop, lido com `git show develop:...`), base local `engepad_*` só para contagens,
ambiente demo para os testes de gravação.

## 1. Desktop

| Tela | Form | Arquivo | Permissão |
|---|---|---|---|
| Consulta de veículos | `TForm_Veiculos` | `Forms And Units/VENDAS/VEICULOS.pas` | 006.01 a 006.05 |
| Cadastro de veículo | `TCad_Veiculos` | `VENDAS/CADVEICULOS.pas` | 006.02 / 006.03 |
| Histórico (menu "Histórico...") | `TForm_ObsVei` | `VENDAS/HistoricoVeicular.pas` | 006.06 consultar (VEICULOS.pas:183), **001.19** incluir (HistoricoVeicular.pas:238), 006.07 excluir (:331) |
| Ordens de serviço (menu "Ordem de Serviço") | `TfrmOrdemServico` + `TfrmCadOrdemServicoEquipamentos` | `VENDAS/ordemServico.pas`, `VENDAS/CadOrdemServicoEquipamentos.pas` | nenhuma |
| Relatório de veículos | `TRel_Veiculos` | `VENDAS/RelVeiculos.pas` | 006.05 |
| Marcas | `TForm_Marcas` / `TCad_Marcas` / `TRel_MarcasVeic` | `_Shared/Marcas.pas`, `CadMarcas.pas`, `RelMarcasVeic.pas` | 007 |
| Modelos | `TForm_Modelos` / `TCad_Modelos` | `_Shared/Modelos.pas`, `CadModelos.pas` | 008 (relatório comentado em Modelos.pas:226) |

- Menu de contexto da consulta de veículos (VEICULOS.dfm:1242): só "Histórico..." e "Ordem de Serviço". Marcas: um item
  invisível ("Exportar esta marca para o site", Marcas.dfm:311). Modelos: nenhum.
- Etiquetas de veículos (`EtiqVeiculos.pas`) é outro item de menu, fora destas telas.

### Histórico (HistoricoVeicular.pas)
Lista `obs_vei` do veículo (data/hora, usuário, data dos dados, contador anterior e informado, observação) e registra
data + km/horímetro + contrato + observação. Grava se houver data e contador, ou só a observação; com data depois da
leitura do cadastro, o contador não pode ser menor; com data antes, não pode ser maior; contador maior que o do
cadastro atualiza `ULT_ATENDIMENTO`/`ULT_KM` (ou `DATA_ULTIMO_HORIMETRO`/`ULTIMO_HORIMETRO`). Contratos: orçamentos
`TIPO = 4` vigentes na data com produto de `cad_prod.VEICULO_ID` = veículo (LocalizaContrato).

### Ordens de serviço (CadOrdemServicoEquipamentos.pas)
`ordem_servico` + `ordem_servico_item` (produtos e serviços, mesmo mecânico e fornecedor para todos os itens). Regras:
um item ao menos; situação diferente de Aberta pede data de execução; Finalizada pede o contador. Impressão em texto
(VisualizarImpressao). Lê `ZCAD_PARACOD_PROD_OUTROS` (código digitado do produto) e `ZCAD_EMPRDECIMAL_PROD_QTDE_COMPRAS`
/ `..._UNIT_COMPRAS` (casas decimais).

### Defeitos do desktop (não copiados)
1. Compara `CONTROLA_MANUTENCAO` com `'QUILOMETRO'` (sem o S; o banco grava `QUILOMETROS`): nos veículos por km a
   ordem nunca grava o contador nem a última revisão (CadOrdemServicoEquipamentos.pas, btnGravarClick).
2. Ao incluir uma ordem copia a última revisão para o último atendimento, podendo baixar a quilometragem.
3. Grava só a parte inteira da quantidade (`AsInteger`) numa coluna `FLOAT(10,2)`.
4. Relatório de veículos: junta o modelo por `A.CODIGO = C.CODIGO` (mostra o modelo errado) e imprime como "Contato" a
   referência comercial do cliente (`CONTATO4`).
5. Registrar no histórico pede a 001.19 (Clientes > Inserir observações).

## 2. Decisões aplicadas

| # | Assunto | Decisão |
|---|---|---|
| 1 | Histórico no "Mais ações" | Janela com a leitura atual, registro (data, km/horímetro, contrato, observação) e a lista com exclusão. Mesmas regras do desktop + data não futura e contador/data exigidos juntos. |
| 2 | Permissão do registro no histórico | 006.03 (Alterar veículo), como o formulário do SAX Web já fazia, em vez da 001.19 do desktop. Consultar 006.06, excluir 006.07. |
| 3 | Ordens de serviço no "Mais ações" | Lista com filtro de situação, Nova, Alterar e Imprimir (PDF no modelo padrão). Sem exclusão (o desktop também não exclui). |
| 4 | Permissão das ordens | Consultar 006.01, incluir/alterar 006.03, imprimir 006.05 (o desktop não confere). Sem código novo. |
| 5 | Contador da ordem | Grava a última revisão (km ou horímetro), só se a ordem não for mais antiga que a revisão; sobe o último atendimento quando passa a leitura atual. Corrige os defeitos 1 e 2. |
| 6 | Quantidade | Até as casas da empresa do login (`DECIMAL_PROD_QTDE_COMPRAS`), no máximo 2 (coluna FLOAT(10,2)). Corrige o defeito 3. |
| 7 | Empresas (filiais) | `ordem_servico` e `obs_vei` não têm empresa; o contrato do histórico só aparece/é aceito das empresas liberadas; a coluna/filtro "Orçamentos/pedidos" passou a contar só as empresas liberadas. |
| 8 | Relatório de veículos | PDF "Relação de veículos" com código, data de cadastro e o telefone do cliente (no lugar da referência comercial); filtros do desktop (código, cadastro, cliente, transportadora, marca, modelo, ano) pelo filtro avançado. Corrige o defeito 4. |
| 9 | Relatórios de marcas e modelos | Marcas: o PDF da listagem já cobre (código e descrição, mais veículos e modelos). Modelos: o desktop não tem relatório (comentado): não se aplica. |
| 10 | Colunas e filtro avançado | Novos: código, tipo de rodado, tipo de carroceria, último horímetro, ordens de serviço (e "não finalizadas" no filtro). |
| 11 | Exclusão de veículo | Passa a conferir também as ordens de serviço (409). |
| 12 | Parâmetros | Assunto "Veículos e ordens de serviço de veículos": `COD_PROD_OUTROS` (sistema, só desktop) e `DECIMAL_PROD_QTDE_COMPRAS` (empresa). Cadastro, histórico, marcas e modelos não leem parâmetros. |
| 13 | Banco | `scripts_banco/script_veiculos_revisao.sql` (índices + órfãos para NULL). Sem unicidade de placa/descrição (o desktop aceita placa vazia com frota). |
| 14 | Regras do cadastro diferentes do desktop (mantidas) | O desktop exige cliente, ano, combustível e tipo de veículo e aceita placa ou frota; o SAX Web exige placa, marca e modelo (decisão anterior da tela refeita). Fica para revisão do responsável. |

## 3. Revisão do banco (engepad local, 19/11/2026)

`cad_veic` 15, `cad_marc` 5, `cad_mode` 10, `obs_vei` 0, `ordem_servico` 0. Vínculos de `cad_veic`: cliente, marca e
modelo 15 preenchidos; transportadora, mecânicos, tipo e dispositivo 15 zerados; proprietários 15 nulos; nenhum órfão;
nenhum modelo de outra marca; nenhuma placa, marca ou modelo repetido. Sem índice: `ordem_servico.EQUIPAMENTO_ID`,
`ordem_servico_item.ORDEM_SERVICO_ID`, `cad_prod.VEICULO_ID` (criados), `cad_nf.VEICULO`, `cad_cte.ID_VEICULO`,
`mapa_carga.VEICULO`, `cad_pesagem.VEICULO_ID` (tabelas grandes de movimento, só lidas ao excluir: não alterados).
`obs_vei.VEICULO` tem chave estrangeira para `cad_veic`. `lotes_ped.MARCA_VEIC/MODELO_VEIC` são texto (não vínculo).
