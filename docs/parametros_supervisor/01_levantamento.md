# Telas de Configurações > Supervisor — levantamento do desktop e decisões do SAX Web

Sete telas do menu Configurações > Supervisor do SAX desktop, em Parâmetros no SAX Web. Nenhuma mudou a estrutura do banco.

| Desktop | SAX Web | API | Permissão |
|---|---|---|---|
| Eventos de Impressão de Usuário (uImpressaoUsuarioLOG.pas) | `param/print_events` | `/eventos_impressao` | 065.01; relatório e exportação 065.03 |
| Eventos de Custos e Preços (LogProd.pas) | `param/cost_events` | `/eventos_custos` | 338.01 |
| Usuários Logados (uComputadoresLogados.pas) | `param/logged_users` | `/usuarios_logados` | 065.01; as ações, só supervisor ou acesso restrito |
| Parâmetros Ranqueamento de Vendas (u_cadastroParametrosRanqueVendas.pas) | `param/sales_ranking_settings` | `/parametros_sistema` (já existia) | 076.01 |
| Grupos de Produtos por Empresa (u_cadastroParametrosGruposProdutos.pas) | `param/company_groups` | `/empresas_grupos` | 076.01 |
| Ativar ou Atualizar Empresa (TCAD.ConsultaDadosEmpresa, DADOS.pas) | `param/company_activation` | `/empresa_xkey` | 315.01 consultar, 315.03 gravar |
| Atualizar Tabelas Espelho (gerarTabelasEspelho, Funcoes.pas) | `param/mirror_tables` | `/tabelas_espelho` | 715.01 |

A 715.01 é conferida pelo desktop, mas não está em permissoes_funcoes nem na árvore: na prática, só o supervisor passa.

## 1. Eventos de impressão e de custos e preços

- Tabelas: `principal.impressao_relatorios` e `xlog.log_prod`. Só leitura.
- As duas listagens usam a mesma base: utils/listagem_sql.js na API; Events_base.php, param/events/lista.php e
  param/events/listagem.js no saxweb3.0.
- Período: abrem com os eventos de hoje, como no desktop.
- Usuário: no desktop, os eventos de impressão abrem filtrados pelo usuário do login. No SAX Web, abrem com todos.
- Prévia do evento de custos: o evento anterior do mesmo produto e tabela (rodapé do desktop) e os "Detalhes de Custo
  Médio" (`principal.historico_custo_produto`), só nas origens FE (nota de entrada) e PR (ordem de produção).
- O relatório em PDF de custos sai agrupado por produto, como o do desktop. O PDF aceita até 2.000 registros.
- `log_prod` não tem índice por data. Numa base com 1,6 milhão de linhas, a consulta leva cerca de 0,6 s.
- O subgrupo só vale dentro do grupo: no filtro avançado, o valor é `grupo:subgrupo`.

## 2. Usuários logados

- `principal.empresa_acesso` é gravada só pelo login do SAX desktop: quem usa só o SAX Web não aparece.
- Situação: ONLINE (visto há até 30 segundos), HOJE, ONTEM ou ANTES.
- Limite por módulo: `principal.empresas_liberacao` com a verificação de hoje. Sem verificação hoje, só a contagem.
- "Limpar acessos" apaga os acessos e a última liberação de cada empresa, como o desktop.
- Conexões: o servidor e o usuário do banco são comuns a vários clientes. Só entram as conexões dos bancos do prefixo da
  empresa. As da própria API aparecem marcadas (`da_api`) e nunca são encerradas.
- O KILL lê a lista de novo na hora e usa só ids que saíram dela. O comando SQL em execução só vai para o supervisor.

## 3. Grupos de produtos por empresa

- `principal.empresas_grupos` não tem chave única nem estrangeira. A API confere a empresa e os grupos e troca a lista numa
  transação, com a linha da empresa bloqueada.
- Com `EXIGIR_EMPRESA = 'S'`, a tela abre com a empresa do login escolhida, como o FormShow do desktop
  (`GET /empresas_grupos/opcoes`, só se ela estiver liberada ao usuário).
- Efeito: em Compras > Estoque e entrega futura, escolher uma empresa com grupos oferece marcá-los no filtro, como o desktop
  (u_relEstoqueEntregaFutura.cmbEmpresaChange).

## 4. Ativar ou atualizar empresa

- Só atualiza empresa já cadastrada: criar continua com o suporte ou o desktop. O CNPJ é o do cadastro.
- O usuário vê os dois cadastros lado a lado e escolhe os campos. A API lê a Xkey de novo ao gravar.
- Dado vazio na Xkey não apaga o da empresa, e o nome fantasia não muda. O código IBGE vem da cidade e da UF.
- `XKEY_CLIENTE_URL` (.env, opcional) troca o endereço da consulta, para testes.
- Não feito: a data de ativação (`AtualizarDataAtivacao`), que o desktop grava direto no banco da Xkey. A API não tem
  acesso a esse banco.

## 5. Tabelas espelho

- Tabelas: cad_nf, mvto_produtos, mvto_tributos, mvto_servicos, cad_cte e cte_composicao_servico, com o sufixo `_espelho`.
- A tela mostra o plano antes de executar. O espelho recebe a tabela e as colunas que faltam (na posição da origem, porque a
  sincronização copia com `SELECT *`), os tipos diferentes e a chave primária. Colunas que a origem não tem mais são
  retiradas.
- As notas do espelho não são apagadas.
- Um `ALTER TABLE` por tabela. `GET_LOCK` impede duas execuções ao mesmo tempo (409).

## 6. Auditoria

Toda gravação entra no Log de usuário: `empresas_grupos`, `empresas`, `empresa_acesso`, `conexoes_banco` e
`tabelas_espelho`. O ranque grava em `parametros`.
