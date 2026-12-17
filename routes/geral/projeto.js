var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var projeto = require("../../controllers/geral/projeto");
var carteira = require("../../controllers/geral/projeto_carteira");
var analise = require("../../controllers/geral/projeto_analise");
var modelo = require("../../controllers/geral/projeto_modelo");
var portal = require("../../controllers/geral/projeto_portal");

/* GET projetos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os projetos — Financeiro > Cadastros > Projetos e modais de busca de outras telas.<br><br>
            Cada registro traz também <code>nome_cliente</code>, <code>nome_responsavel</code>, <code>nome_centro_custo</code>, <code>nome_status</code>, <code>cor_status</code>, <code>papel</code> (responsavel, interessado, ambos ou null), <code>atrasado</code>/<code>dias_atraso</code> e <code>qtd_lancamentos</code> (contas a pagar e a receber das empresas liberadas para o usuário).<br><br>
            <b>Exemplo</b> — projetos ativos: <code>GET /projeto?ativo=S</code>` */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;,&quot;ordem&quot;}]. Campos: id_projeto, descricao, ativo, data_cadastro, data_inicio_estimado, data_fim_estimado, data_inicio_real, data_fim_real, rece_estimado, nome_cliente, nome_responsavel, nome_centro_custo, qtd_lancamentos ou uma das colunas pedidas em <code>colunas</code>. Padrão: id_projeto desc.', example: '[{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por descrição ou código. Termine com vírgula, ponto ou asterisco para código exato (ex.: 12,).', example: 'Reforma' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S ou N.', example: 'S' } */
        /* #swagger.parameters['cliente_id'] = { in: 'query', type: 'integer', description: 'Só os projetos deste cliente.' } */
        /* #swagger.parameters['status_id'] = { in: 'query', type: 'integer', description: 'Só os projetos deste status.' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON; catálogo em GET /projeto/filtros). 422 se inválido.' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 devolve só { total }.' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (catálogo em grid_preferencia/projetos), devolvidas como col_<chave>.' } */
        /* #swagger.parameters['meus'] = { in: 'query', type: 'string', description: '1 = só os projetos em que o usuário é responsável ou interessado.' } */
        /* #swagger.parameters['modelo'] = { in: 'query', type: 'string', description: 'Modelos de projeto: vazio = só os projetos (padrão: os modelos ficam fora da listagem e das buscas), S = só os modelos, todos = os dois.', example: 'S' } */
        /* #swagger.parameters['codigos'] = { in: 'query', type: 'string', description: 'Códigos separados por vírgula (até 50; ex.: os projetos recentes do usuário), devolvidos nessa ordem.' } */
	projeto.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado da listagem de projetos (obras): <code>campos</code> e <code>atalhos</code>.` */
	projeto.filtros(req, res);
});

/* GET regras do cadastro (parâmetros do desktop) */
router.get('/regras', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Regras do cadastro de projetos vindas dos parâmetros do sistema: <code>exigir_responsavel</code> (OBRIGATORIO_RESPONSAVEL_PROJETO), <code>cidade_em_um_projeto</code> (PROJETO_CIDADES_IGUAIS = N), <code>produtos_resumo</code> (PRODUTOS_PARA_RESUMO_PROJETOS) e os status de projeto (<code>status</code>, <code>tem_status</code>).` */
	projeto.regras(req, res);
});

/* GET status de projeto */
router.get('/status', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Status de projeto: cad_status com "Projetos" marcado (como o combo do desktop), ativos primeiro: <code>{ total, data: [{ codigo, descricao, cor, ativo }] }</code>.` */
	projeto.status(req, res);
});

/* GET tela inicial do módulo Projetos (carteira) */
router.get('/painel', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Tela inicial do módulo Projetos: a carteira de projetos em blocos.<br><br>
            <code>hoje</code> (posição de hoje: projetos, atrasados, a vencer em 30 dias, andamento, por status, meus projetos, contas a receber/pagar em aberto e vencidas, saldo, orçamentos/pedidos, OPs, atividades vencidas), <code>no_periodo</code> (cada número com <code>{ valor, anterior, variacao }</code> do período anterior), <code>acompanhar</code> (atrasados, pago acima do custo estimado, atividades vencidas, sem status/responsável/interessados/prazo) e <code>carteira</code> (recebimentos, pagamentos, orçamentos/pedidos e OPs por projeto, os <code>limite</code> primeiros), com o <code>papel</code> do usuário em cada projeto.<br><br>
            Exige 1023.01 (403). Cada bloco exige a permissão da tela de origem (115.01, 102.01, 017.03 ou 019.03, 424.01, 1033.01): sem ela volta <code>{ bloqueado: true, permissao, mensagem }</code>. Só o movimento das empresas liberadas ao usuário; títulos agrupados contados uma vez; cancelados fora.` */
        /* #swagger.parameters['periodo'] = { in: 'query', type: 'string', description: 'mes (padrão: do dia 1º até hoje), mes_anterior, ano, 30d ou personalizado (com data_inicial e data_final).', example: 'mes' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Período personalizado (AAAA-MM-DD).' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Período personalizado (AAAA-MM-DD).' } */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só o movimento desta empresa (404 se não estiver liberada).' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S (padrão), N ou todos.' } */
        /* #swagger.parameters['status'] = { in: 'query', type: 'string', description: 'Códigos de status separados por vírgula; &quot;sem&quot; = sem status.' } */
        /* #swagger.parameters['responsavel'] = { in: 'query', type: 'string', description: 'eu, sem, todos ou o código do colaborador.' } */
        /* #swagger.parameters['meus'] = { in: 'query', type: 'string', description: '1 = só os projetos em que o usuário é responsável ou interessado.' } */
        /* #swagger.parameters['limite'] = { in: 'query', type: 'integer', description: 'Itens de cada lista (padrão 10, até 50).' } */
	carteira.painel(req, res);
});

/* GET Resumo dos projetos (uma linha por projeto) */
router.get('/resumo_projetos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Projetos > Resumo dos projetos (o TFRM_ConsultaResumoProjeto do desktop, calculado na hora): por projeto, pedidos faturados e não faturados, vendas, a pagar/pago, a receber/recebido, saldo, OPs, atividades vencidas, status, responsável e o papel do usuário. Devolve <code>{ total, data, totais, bloqueios, so_os_seus }</code>.<br><br>
            Exige 1023.01 (403). Colunas de um bloco sem a permissão da tela de origem vêm null e o bloco aparece em <code>bloqueios</code>. Aceita os filtros do painel (empresa, ativo, status, responsavel, meus) e texto, cliente_id, cadastro_inicial/cadastro_final, avancado (catálogo em /projeto/resumo_projetos/filtros; 422 se inválido), ordem, offset/limit (-1 = todos) e somente_total=1.<br><br>
            Portfólio (gestão de projetos, etapa 6): <code>colunas</code> (chaves da grid; sem ela, as padrão) decide quais colunas de andamento são calculadas — saude (com saude_nome), saude_motivo, fisico, financeiro, proximo_marco, proximo_marco_data, horas_mes, tarefas_vencidas, marcos_vencidos, desvio_base; as não pedidas vêm null e <code>indicadores</code> lista as calculadas. <code>saude</code>=atrasado,atencao,no_prazo,sem_cronograma,concluido filtra pela saúde (422 se inválida).` */
	carteira.resumoProjetos(req, res);
});

/* GET catálogo do filtro avançado do Resumo dos projetos */
router.get('/resumo_projetos/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado do Resumo dos projetos: <code>campos</code> (os de blocos sem permissão ficam fora) e <code>atalhos</code>.` */
	carteira.filtrosResumo(req, res);
});

/* GET Painel do projeto (análise de um projeto) */
router.get('/:id/analise', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Projetos > Consultas > Painel do projeto: andamento e resultado de um projeto.<br><br>
            <code>projeto</code> (faixa: status com a cor, cliente, responsável, papel do usuário, prazos, planejamento), <code>andamento</code> (prazo %, atividades e % concluído, avanço físico das tarefas × tempo × financeiro, saúde com o motivo, atrasos, próximo marco, desvio da linha de base, financeiro com a mão de obra — R$ só com 115.01/1046.04 —, esforço, horas, OPs, a faturar), <code>resultado</code> (receita estimada × vendida × faturada pelas notas × recebida; custo estimado × pago com estouro; margens prevista, realizada e projetada; saldo; a receber/a pagar em aberto e vencidos; vendas por situação com custo; comissões; <code>retrabalhos</code> dos pedidos do projeto com o custo de material, mão de obra e despesas e a margem realizada já com esse custo), <code>no_periodo</code> (com inicio/fim), <code>series</code> (mensal: recebido, pago, a receber, a pagar, saldo acumulado e previsto), <code>previsto_realizado</code>, <code>permissoes</code> e <code>bloqueios</code>.<br><br>
            Exige 1023.01 (403); 404 para projeto inexistente ou empresa não liberada. Blocos com a permissão da tela de origem (115.01, 102.01, 017.03/019.03, 424.01, 1033.01; comissões 365.01; retrabalhos 1048.01): sem ela volta <code>{ bloqueado: true, permissao, mensagem }</code>. Realizado = valor efetivamente pago/recebido; só as empresas liberadas.` */
        /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Início do período (AAAA-MM-DD), opcional; com fim. Vale para no_periodo e para as seções.' } */
        /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Fim do período (AAAA-MM-DD).' } */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só o movimento desta empresa (404 se não estiver liberada).' } */
	analise.analise(req, res);
});

/* GET seção do Painel do projeto (lista leve paginada) */
router.get('/:id/analise/:secao', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista de uma seção do Painel do projeto: recebimentos, pagamentos, orcamentos_pedidos, ops, atividades, equipe, vendas_vendedor, sem_atividade, retrabalhos (cada retrabalho com os custos e, em <code>custos</code>, os lançamentos de material, mão de obra e despesas dos retrabalhos da página; exige 1048.01), horas (por pessoa, por atividade/tarefa e <code>por_tarefa</code> — tarefas principais, previstas × apontadas) ou burndown (<code>{ modo: horas|tarefas, agrupamento, inicio, fim, hoje, total, pontos: [{ data, restante, ideal }] }</code>). Devolve <code>{ secao, total, limit, offset, itens, totais }</code> (equipe e sem_atividade têm formato próprio).<br><br>
            Mesmas permissões e empresas da análise: seção sem a permissão da tela de origem responde 403 com o caminho; comissões por vendedor só com 365.01.` */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 20, até 1000; -1 = todos (exportação).' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Paginação.' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'Títulos: aberto, vencido ou pago. Orçamentos/pedidos: em_aberto, reprovados, a_faturar, faturados, baixa_manual, cancelados ou vendidos (padrão: todos menos cancelados). OPs: abertas, encerradas ou atrasadas. Retrabalhos: abertos ou resolvidos.' } */
        /* #swagger.parameters['atividade'] = { in: 'query', type: 'integer', description: 'Títulos de uma atividade.' } */
        /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Período (AAAA-MM-DD), com fim.' } */
        /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Período (AAAA-MM-DD).' } */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Só o movimento desta empresa.' } */
	analise.secao(req, res);
});

/* Portal do cliente do projeto (etapa 7a): links por pessoa do cliente, envio, acessos e respostas da equipe */
router.get('/:id/portal', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Card "Portal do cliente" do Painel do projeto: <code>{ pode_gerenciar, links: [{ id, nome, email, telefone, vale_ate, ativo, situacao, situacao_nome, enviado_em, enviado_canal_nome, ultimo_acesso, acessos, criado_por, revogado_por }], sugestao (cliente do projeto), tarefas_visiveis, aguardando_aprovacao, comentarios, validade }</code>.<br><br>Exige 1023.01 (403); 404 se o projeto não existe; 409 <code>sem_portal</code> sem o script_projetos_portal.sql.` */
	portal.painel(req, res);
});
router.get('/:id/portal/acessos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Acessos ao portal do cliente (data, IP, navegador, ação: abriu, comentou, aprovou, pediu ajuste, baixou arquivo), os mais recentes primeiro. Exige 1023.01.` */
        /* #swagger.parameters['link'] = { in: 'query', type: 'integer', description: 'Só os acessos de um link.' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100, até 500.' } */
	portal.acessos(req, res);
});
router.post('/:id/portal/links', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Gera o link do portal para uma pessoa do cliente <code>{ nome, email, telefone, validade_dias (padrão 90, até 365), empresa }</code>. O código sai só nesta resposta, em <code>link.codigo</code> (o banco guarda o SHA-256); o front cifra com o CNPJ e monta a URL /portal/&lt;código&gt;. Exige 1023.08 (403); 422 com os campos; 409 se o projeto encerrou há mais de 30 dias. Vai para o log do projeto.` */
	portal.gerar(req, res);
});
router.post('/:id/portal/links/:link/novo_codigo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Código novo para o link da pessoa (o anterior deixa de funcionar); devolve <code>link.codigo</code> uma vez. Exige 1023.08; 409 se o link não está ativo.` */
	portal.novoCodigo(req, res);
});
router.post('/:id/portal/links/:link/renovar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Nova validade a partir de hoje <code>{ validade_dias }</code> (até 365; limitada a 30 dias depois do fim do projeto). Exige 1023.08; 409 se revogado.` */
	portal.renovar(req, res);
});
router.post('/:id/portal/links/:link/revogar', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Revoga o link: a página passa a responder "link inválido". Exige 1023.08.` */
	portal.revogar(req, res);
});
router.post('/:id/portal/links/:link/envio', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Registra o envio do link <code>{ canal: C (copiado) | W (WhatsApp Web) | E (e-mail pelo programa), para }</code>. Exige 1023.08.` */
	portal.envio(req, res);
});
router.post('/:id/portal/links/:link/whatsapp', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Envia o link pelo XKEYchat da empresa do link <code>{ link, para }</code>; sem o XKEYchat ativo, 409 com <code>sem_xkeychat</code> (o front abre o WhatsApp Web). Exige 1023.08.` */
	portal.whatsapp(req, res);
});
router.post('/:id/portal/links/:link/email', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Envia o link por e-mail pelo SMTP da empresa do link <code>{ link, para }</code>, com cópia para quem envia; sem SMTP, 422 com <code>sem_smtp</code>, assunto e corpo (o front abre o programa de e-mail). Exige 1023.08.` */
	portal.email(req, res);
});
router.post('/:id/portal/comentarios', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Resposta da equipe visível ao cliente no portal <code>{ texto, tarefa? }</code> (no projeto em geral ou numa tarefa visível ao cliente). Exige 1023.08; 422 com os problemas.` */
	portal.comentar(req, res);
});

/* GET pessoas do modelo de projeto (troca de pessoas) */
router.get('/:id/pessoas_modelo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Pessoas que aparecem no modelo de projeto (responsável e interessados do projeto; responsáveis, auxiliares e interessados das tarefas, sem as canceladas), para a troca de pessoas do "Novo projeto a partir do modelo": <code>{ modelo: { id_projeto, descricao, modelo, inicio, responsavel_id }, atividades, tarefas, pessoas: [{ codigo, nome, ativo, existe, papeis, responsavel_projeto, interessado_projeto, responsavel_tarefas, auxiliar_tarefas, interessado_tarefas }] }</code>.<br><br>Exige 1023.01 (403); 404 se o projeto não existe.` */
	modelo.pessoasModelo(req, res);
});

/* POST salvar o projeto como modelo */
router.post('/:id/salvar_modelo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Copia o projeto num <b>modelo de projeto</b> novo (MODELO = S), com as mesmas datas: dados do projeto (status, centro de custo, grupos, esforço estimado, textos), interessados, atividades (sem custo nem receita), tarefas, subtarefas e marcos (sem as canceladas), dependências, horas previstas, auxiliares e interessados das tarefas. Tudo "A fazer", 0%, sem datas reais, comentários, arquivos, horas apontadas nem linha de base.<br><br><b>Corpo:</b> <code>{ descricao }</code> (nome do modelo, até 100, sem repetir).<br><br>Exige 1023.06 (403); 404 se o projeto não existe; 422 com a lista dos problemas. Registrado no log de auditoria ("Copiado do projeto"). Resposta: <code>{ id, id_projeto, descricao, copiados, deslocamento_dias }</code>.` */
	modelo.salvarModelo(req, res);
});

/* POST novo projeto a partir do modelo */
router.post('/:id/novo_do_modelo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um projeto a partir do modelo (o código precisa ser de um modelo de projeto), com a mesma cópia do "salvar como modelo". Prazos = data de início nova + (data no modelo − início do modelo), em dias corridos.<br><br><b>Corpo:</b> <code>{ descricao, cliente_id, data_inicio (AAAA-MM-DD), responsavel_id, pessoas: { "de": para } }</code> — sem <code>responsavel_id</code> vale o responsável do modelo (trocado); pessoa sem troca continua a mesma.<br><br>Exige 1023.02 (403); 404 se o modelo não existe; 422 se não é modelo, nome vazio ou repetido, sem data de início, cliente ou colaborador inexistente ou inativo, pessoa da troca que não está no modelo, ou sem responsável com OBRIGATORIO_RESPONSAVEL_PROJETO. Tudo numa transação; auditoria com "Criado a partir do modelo". Resposta: <code>{ id, id_projeto, descricao, copiados, deslocamento_dias }</code>.` */
	modelo.novoDoModelo(req, res);
});

/* GET resumo do projeto (prévia da listagem) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dados do painel de prévia da listagem de projetos: identificação, status, prazos (atraso), implantação, planejamento, <code>financeiro</code> (contas a pagar e a receber das empresas liberadas; bloco <code>bloqueado</code> sem 115.01 / 102.01), <code>vendas</code> (orçamentos/pedidos; bloqueado sem 017.03 e 019.03), <code>atividades</code>, interessados, clientes vinculados e cidades.<br><br>Exige 1023.01 (403); 404 se o projeto não existe.` */
	projeto.resumo(req, res);
});

/* GET projeto */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna o projeto com os nomes dos vínculos, os textos (observação, justificativa, premissas, restrições; o RTF do desktop vem como texto e <code>textos_formatados</code> diz quais tinham formatação), as listas <code>interessados</code>, <code>clientes_vinculados</code> e <code>cidades</code> (sem repetir), <code>usos</code> (onde é usado) e <code>realizado</code> (contas a pagar/receber do projeto; bloco bloqueado sem 115.01/102.01). Projeto inexistente devolve null.` */
	projeto.read(req, res);
});

/* POST projeto */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um projeto (obra).<br><br>
            <b>Corpo:</b> descricao (até 100, gravada como digitada), status_id (obrigatório: status de projeto ativo), ativo (S/N), cliente_id, centro_custo_id, responsavel_id, fornecedor_id, grupo_cliente_id, grupo_produto_id, datas (AAAA-MM-DD: data_inicio_estimado, data_fim_estimado, data_inicio_real, data_fim_real, data_visita_tecnica, data_survey, data_projeto, data_aprovacao), esforco_estimado, esforco_real, custo_estimado, custo_real, receita_estimada, receita_real, qtde_clientes_estimado, faturamento_estimado, observacao, justificativa, premissas, restricoes (texto simples), interessados (códigos de colaborador), clientes_vinculados (códigos de cliente), cidades (códigos IBGE), projuris_id, modelo (S = modelo de projeto: marcar ou desmarcar exige 1023.06, 403).<br><br>
            Exige a permissão 1023.02 (403). Descrição vazia ou repetida, status faltando (ou nenhum status de projeto cadastrado) ou que não é de projeto, código inexistente ou inativo, data ou valor inválido, fim antes do início e cidade já usada em outro projeto (PROJETO_CIDADES_IGUAIS = N) respondem 422 com a lista. Projeto e listas gravados numa transação, sem repetir. Registrado no log de auditoria.` */
	projeto.create(req, res);
});

/* PUT projeto */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera um projeto (mesmo corpo do POST). Campo ou lista que não vem no corpo fica como está (inclusive o status e o identificador); a lista enviada substitui a gravada (inclui os novos, tira os removidos).<br><br>Exige a permissão 1023.03 (403); 422 com a lista dos problemas. Registrado no log de auditoria.` */
	projeto.update(req, res);
});

/* DELETE projeto */
router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais projetos (códigos separados por vírgula).<br><br>Exige a permissão 1023.04 (403). Tudo ou nada: projeto usado em contas a pagar/receber, rateios, orçamentos, alçadas, atividades ou outros cadastros responde 409 com os vínculos — o caminho é inativar. Interessados, clientes vinculados e cidades são excluídos junto.` */
	projeto.delete(req, res);
});

module.exports = router;
