# Acesso do contador

Sem chamado: Melhoria interna. Plano e seis decisões aprovados em 24/12/2026.

## Decisões aprovadas

| # | Decisão |
|---|---|
| 1 | O contador trabalha no SAX de cada cliente, sem portal separado agora (igual à decisão 6 de `../fiscal/fase3_cbs.md`). |
| 2 | Alteração de regra de imposto vale na hora, com simulação, log e aviso à empresa; aprovação opcional por parâmetro. |
| 3 | Mês fechado bloqueia alterações fiscais, com reabertura por permissão. |
| 4 | Dados financeiros ficam fora do perfil padrão; a empresa libera se quiser. |
| 5 | A transmissão do SPED continua no programa da Receita; o SAX gera o arquivo e guarda o recibo. |
| 6 | Um acesso de contador gratuito por empresa (a regra comercial ainda será definida). |

Etapas: 1 acesso e segurança; 2 área do contador; 3 pacote mensal de XML; 4 regras de imposto com simulação, aviso e
vigência; 5 conferência, SPED e fechamento; 6 guias, pendências e documentos; 7 painel do escritório (depois do piloto).

## Etapa 1: acesso e segurança (aprovada em 24/12/2026, implementada; scripts aplicados só no demo)

### Banco: `${DB_PREFIX}_publico.cad_vend`

| Coluna nova | Tipo | Uso |
|---|---|---|
| `TIPO_ACESSO` | `enum('INTERNO','CONTADOR') NOT NULL DEFAULT 'INTERNO'` | Liga as regras de acesso externo |
| `ACESSO_VALIDO_ATE` | `date NULL` | Último dia de acesso; nulo = sem prazo |

Sem chave estrangeira, índice novo ou permissão nova. O desktop ignora as duas colunas.

### Revisão do banco (24/12/2026, demo e engepad, só leitura)

- `cad_vend`: chave primária `CODIGO`. `GRUPO_USUARIO_ID` com índice: demo 13 colaboradores (9 nulos, 0 órfãos);
  engepad 122, todos nulos.
- `XKEY_USUARIO_ID` (única) existe na engepad e falta no demo: aplicar `script_cad_vend_xkey_usuario.sql` lá antes.
- `grupo_usuario` e `permissoes_grupo_usuario`: chave primária, unicidade (grupo, opção) e FK com `ON DELETE CASCADE`. Sem mudança.
- `usuario_filial`: única (usuário, filial), sem FK. Órfãos: demo 1 filial em 25 linhas; engepad 36 filiais e 3
  usuários em 146. Não afetam esta etapa e não são tratados aqui.
- `permissoes_funcoes`: na engepad faltam 383.03, 1052.07 e os itens 1060, 1063 e 1064 (scripts já existentes). O
  script do grupo inclui só o que existe no catálogo e completa ao rodar de novo.

### Regras da API para `TIPO_ACESSO = 'CONTADOR'`

1. Entra só pela conta Xkey. O login por usuário e senha é recusado e a gravação troca a senha por uma aleatória, para
   não ficar senha em branco (primeiro acesso) nem entrada pelo desktop.
2. Não pode ser supervisor (422 ao gravar).
3. Acesso vencido: login recusado e sessão aberta encerrada na próxima requisição (`verificarjwt`). Aviso no sino do
   supervisor 15 dias antes.
4. Lista de rotas liberadas, no modelo de `utils/token_api_rotas.js`: rota fora da lista responde 403, inclusive as
   consultas que hoje não conferem permissão. As telas que a empresa liberar a mais (ex.: financeiro) entram por permissão.
5. Filiais: as de `usuario_filial`, como hoje.

### Grupos prontos (script reexecutável, no modelo de `script_contador_cbs.sql`)

- **Contador (consulta)**: 021.01, 034.01, 035.01, 036.01, 037.01, 064.01, 067.01, 069.01, 087.01, 096.01, 096.05,
  097.01, 163.01, 164.01, 165.01, 166.01, 167.01, 167.02, 172.01, 313.01, 355.01, 357.01, 368.01, 378.01, 382.01,
  383.01, 391.01, 398.01, 692.01, 712.01, 713.01, 716.01, 1020.01, 1050.01, 1051.01, 1066.01, 1067.01, 1068.01, 1070.01 e as do
  grupo "Contador (CBS)".
- **Contador (fiscal)**: o de consulta mais incluir e alterar (.02 e .03) em 034, 036, 355, 357, 378, 391, 692, 712,
  713, 716 e 1020, e 383.03 (gerar o SPED e marcar como transmitido). Sem excluir regras.

Funções .01 que no SAX também gravam: para o contador, gravar em Competências (163.01) e Histórico contábil (172.01) pede
a 164.02, e gerar ou alterar o SPED (383.01) pede a 383.03 (`utils/contador_rotas.js`). Para os demais usuários nada muda.

### Como usar

Colaboradores > Mais ações > Acesso do contador (só supervisor), depois de vincular o usuário Xkey. Em seguida, aplicar um
dos grupos em Permissões de acesso e conferir a Liberação de filial. O aviso de prazo sai às 7h10 no sino dos supervisores.

### Ao publicar

Aplicar `script_cad_vend_xkey_usuario.sql` e `script_acesso_contador.sql` **antes** da API: sem as colunas ninguém é contador,
mas a coluna e o filtro "Contador" de Colaboradores dão erro se forem escolhidos.

### Limites conhecidos

- Buscas de cliente, fornecedor e produto nos formulários de regras pedem 001.01, 002.01 e 009.01, que não estão nos grupos.
- "Meu perfil" fica bloqueado (as rotas `/colaborador` são negadas ao contador).
- O que a empresa liberar a mais segue as rotas dos tokens de integração (`utils/token_api_rotas.js`) e pode faltar alguma
  tabela auxiliar da tela.

### Verificação em duas etapas

Na conta Xkey (saxwebv2), uma vez para todos os clientes do contador, e não no banco de cada empresa. Depende de
mudança no saxwebv2, entregue à parte.
