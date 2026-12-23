# SPED Fiscal: etapa 3 (tela) — API e desktop

Parte da API e do desktop da tela **Contábil e Escrita > SPED > Gerar SPED Fiscal** e dos cadastros **Créditos de ICMS,
ICMS ST e IPI** e **Indicadores de benefício** (decisões aprovadas em 13/12/2026). O front (SAX Web) é feito à parte, com
base nos endpoints abaixo.

## Decisões

1. Os dois cadastros ganham telas próprias em Contábil e Escrita > SPED, no padrão de listagem e cadastro.
2. Permissões: **383** (Sped Fiscal e Sped Pis/Cofins) para gerar, com a função nova **383.03 Marcar como transmitida**;
   **692** (Creditos ICMS/ICMSST/IPI, 692.01 Consultar, .02 Novo, .03 Alterar, .04 Excluir) para os créditos e também para o
   indicador de benefício: no desktop a tabela `sped_ajuste_beneficio` (etapa 0) não tem tela nem permissão própria, e é um
   parâmetro do mesmo assunto (o que o arquivo informa nos ajustes), lido pelo mesmo gerador.
3. O arquivo gerado fica guardado sem prazo (o histórico das gerações não é apagado; decisão 14 do motor).

## Revisão do banco (13/12/2026, demo e engepad; na engepad só leitura)

### `principal.sped_fiscal_creditos` (créditos, 692)

- Estrutura igual nas duas bases: chave primária `ID` (auto incremento), chave única `idx_sped_fiscal_creditos`
  (`FILIAL`, `ID_TRANSACAO`, `ID_SERIE`, `CFOP`) — impede regra repetida —, latin1, sem chave estrangeira (o desktop grava
  0 para "sem vínculo"; a API valida os códigos ao gravar). `CFOP` varchar(5) no formato `1.102`; flags `enum('S','N')`.
- engepad: 92 regras em 2 empresas (86 na 1, 6 na 2); 0 vínculos zerados (empresa, transação, série, CFOP); 0 órfãos
  (empresa, transação da empresa, série, série de outra empresa); 0 CFOP fora do formato; 0 transações que não são de
  entrada; 0 séries fora da transação; **4 CFOPs que não estão mais na lista da transação** (a transação mudou depois:
  a API aceita com aviso e a listagem marca "Conferir"). A maioria das regras está com ICMS, ST e IPI = N e "outras
  despesas" = S.
- demo: tabela vazia antes do gerador (agora com 5 regras pela API).
- O que o front envia é o que a API grava: `filial`, `transacao`, `serie`, `cfop` (com ou sem ponto), `creditar_icms`,
  `creditar_icmsst`, `creditar_ipi`, `icmsst_outras_despesas`, `ipi_outras_despesas` (S/N ou true/false).
- O desktop (`u_cadastroParamCreditosSped.pas`) apaga todas as regras da empresa e grava de novo; a API grava uma a uma
  (o `ID` muda no desktop a cada gravação, por isso o histórico usa o `ID` da API).
- **Nenhum script de estrutura**: a tabela já tem chave, unicidade e não há órfãos.

### `principal.sped_ajuste_beneficio` (indicador de benefício)

- Não existia no demo nem na engepad (script da etapa 0, `script_sped_ajuste_beneficio.sql`, versão 4.4.0.9, ainda não
  aplicado). Aplicado no demo em 13/12/2026 (duas vezes). Chave primária `COD_AJ` varchar(10), `IND_BENEFICIO` char(1)
  padrão '0', `DESCRICAO`, `DATA_ALTERACAO`, `LIG_ID_USUARIO`; latin1. Sem a tabela, a API responde 409 explicando que
  falta atualizar o banco (versão 4.4.0.9).
- A tabela não é por empresa: o código do ajuste já traz a UF. Por isso não há filtro de filial nesse cadastro.

### `principal.sped_geracao` (gerações)

- Criada na etapa 2 (`script_sped_geracao.sql`); sem mudança. Listagem pelas empresas liberadas (`filiais.condicao`).

### Permissões (`permissoes_funcoes`)

- demo e engepad iguais antes do script: 383.01 Acessar, 383.02 "Excuir" (`NUMERO_LINHA_ARQUIVO` 3071), 692.01–692.04.
- Script novo `scripts_banco/script_sped_transmitida_permissao.sql`: 383.03 "Marcar como transmitida"
  (`NUMERO_LINHA_ARQUIVO` nulo). Aplicado no demo (duas vezes); não aplicado na engepad nem em cliente.
- `PERMISSOES.xml` do desktop: 3ª linha do `<Chave Item="383">` (ramo `tarefa/sped-fiscal-tela` do newsax). A árvore
  (`CONTABIL-TREEVIEW.TRV`) já tem 383 e 692 e não muda.

## Endpoints

### Gerações — `/contabil_sped_fiscal` (383.01; transmitida também 383.03)

- `GET /` — listagem padrão: `texto` (arquivo, recibo, empresa, usuário, período MM/AAAA), `filial`, `ano`, `mes`,
  `periodo_inicio`/`periodo_fim` (AAAA-MM), `situacao` (P, C, E, T; várias por vírgula), `finalidade` (0/1), `avancado`,
  `colunas`, `somente_total=1`, `ordem` (JSON), `offset`, `limit` (50; até 1000; -1 todas). Resposta `{ total, data }`.
- `GET /filtros` — catálogo do filtro avançado; telas `contabil_sped_fiscal` em `filtro_salvo` e `grid_preferencia`.
- `GET /opcoes?filial=&ano=&mes=` — além do que já trazia: `opcoes_geracao` (catálogo das opções, por grupo, com tipo,
  valores, dependência e explicação), `padroes` (valores iniciais), `espelho` (sincronização do espelho no período),
  `periodos` (24 meses com a situação do último arquivo) e `pode_transmitir` (383.03).
- `POST /validar`, `POST /gerar`, `GET /:id`, `GET /:id/arquivo` — sem mudança.
- `PUT /:id/transmitida` — exige 383.01 e **383.03** (403 com o caminho).

### Créditos — `/contabil_sped_creditos` (692)

- `GET /` (692.01): `texto`, `filial`, `creditar_icms`/`creditar_icmsst`/`creditar_ipi` (S/N), `fora_da_transacao` (S/N),
  `avancado`, `colunas`, `somente_total`, `ordem`, `offset`, `limit` (100; -1 todas). Só empresas liberadas.
- `GET /filtros`, `GET /opcoes?filial=` (empresas liberadas, séries da empresa, transações de entrada com as séries e os
  CFOPs como o desktop oferece), `GET /:id` (com `avisos`).
- `POST /` (692.02, 201 com `avisos`), `PUT /:id` (692.03), `DELETE /:id[,id...]` (692.04, tudo ou nada).
- Erros: 422 com `erros` (todos os problemas), 409 com `existente` (regra repetida), 404 (empresa não liberada ou regra
  inexistente), 403 com `permissao` e o caminho.

### Indicador de benefício — `/contabil_sped_beneficio` (692)

- Mesmas rotas. Código de 8 (apuração: E111, E220, 1921) ou 10 caracteres (documento: C197, D197), começando pela UF,
  gravado em maiúsculas (código padronizado da tabela 5.1.1/5.3 da UF); indicador 0, 1, 2, 3 ou 9. 409 com código
  repetido ou sem a tabela no banco.

## C176 (ressarcimento do ICMS ST) — mantido como está

A API continua lendo o C176 de `${DB_PREFIX}_sped_efd.recuperacao_mvto`, gravado pelo desktop. **Não foi calculado na
API** porque a rotina do desktop (`GerarRecuperacaoICMScomST`, `GerarSpedFiscal.pas`) depende do saldo persistente
`sped_efd.recuperacao_st`: cada entrada com ST tem a quantidade já usada (`QTDE_UTILIZADA`) acumulada entre os meses, e
essa quantidade já foi declarada em arquivos transmitidos. Recalcular em memória daria outro consumo e arriscaria pedir
ressarcimento em duplicidade; inventar essa regra fere a orientação de não criar regra fiscal. Na engepad,
`recuperacao_mvto` está vazia e `recuperacao_st` tem 71 entradas (16/02/2022 a 01/09/2026), nenhuma usada.
O cálculo novo, com saldo próprio, está em `ressarcimento_st.md`; o C176 passa a usá-lo na entrega 3 dessa etapa.
Proposta para a etapa 4: tabela própria no `principal` com o consumo por geração (gravada na mesma transação da geração
e desfeita ao gerar de novo o período), com o saldo inicial importado de `recuperacao_st`.

## Ambiente demo

`demo/dados/sped_fiscal.js` (depois do espelho fiscal): cadastros fictícios para o mês passado da empresa 1 gerar sem
bloqueio, 5 regras de crédito e 4 indicadores pela API (um de cada alterado) e a original transmitida + substituto
concluído. Ver `demo/README.md`.
