# Empresas: Receitas SPED, Qive e parâmetros usados pela web

Sem chamado (refatoração). Levantamento de 22/12/2026. **Decisões aguardando aprovação.**

## Desktop

- **Receitas Sped Fiscal** (`_Shared/forms_cadastro/u_cadastroParamSped.pas`): 8 colunas de `principal.empresas`. Seis já estão no catálogo
  (assunto `sped_fiscal`). Faltam `SPED_SOMAR_ICMSST_AOPRODUTO` e `SPED_TRANSPORTADORA`, que o gerador da web já lê
  (`services/sped_fiscal/blocoC.js`). A tela do desktop não confere permissão. Ao abrir, ela compara o perfil B com a
  empresa logada (`Cad.QDADOS`), e não com a empresa aberta: pode mostrar e gravar C no lugar de B.
- **Qive** (`_Shared/integracoes/Qive/uFrmParametroIntegracaoQive.pas`): `principal.integracao_qive` com ativa, integração automática,
  homologação, API ID e API KEY. "Integração automática" não tem efeito: `isIntegracaoAutomaticaAtiva` não é chamada.
- **Parâmetros**: a tela Empresas não lê parâmetro para funcionar; ela é a que grava os parâmetros das outras telas.

## Banco

- `integracao_qive`: chave primária, FK da empresa com exclusão em cascata, sem unicidade por empresa (a API lê a de menor ID).
  Na base de testes não há linha gravada. As chaves ficam em texto puro, como o desktop lê.
- `empresas.SPED_*`: `enum('S','N')`, padrão N. Sem mudança de estrutura.

## Parâmetros de empresa lidos pela API e ausentes do catálogo

`TLS_FINANCEIRO` e `TLS_FINANCEIRO_TIPO` (e-mail do financeiro), `PRAZO_VENCIMENTO_SUCATA` e `GERAR_FINANCEIRO_SUCATA`,
`STATUS_PEDIDO_ORCAMENTO_PEDIDO` (Mercos e Demander), `ID_REPRESENTANTE` e `DIMOB_COD_MUNICIPIO` (Imobiliária), `MENS_TEC` (documentos da
ordem de serviço). Os da Precode, MKX, Magento 1, Correios e cartão por arquivo ficam com as respectivas integrações.

## Regra já existente a respeitar

Empresa com a Qive ativa não pode passar a Distribuição DF-e para a web (`services/fiscal/dfe/configuracao.js`): dois consumidores no mesmo
CNPJ geram o bloqueio 656. Falta a regra no sentido contrário, ao ligar a Qive.
