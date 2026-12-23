var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tarefa = require("../../controllers/geral/projeto_tarefa");
var comentario = require("../../controllers/geral/projeto_tarefa_comentario");
var visoes = require("../../controllers/geral/projeto_tarefa_visoes");

/* GET tarefas */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as tarefas, subtarefas e marcos dos projetos — Projetos > Tarefas e Minhas tarefas.<br><br>
            Sem a permissão 1045.07 (Ver todos os projetos), só aparecem os projetos de que o usuário participa (responsável do projeto, interessado do projeto, ou responsável, auxiliar, interessado ou criador de alguma tarefa).<br><br>
            Cada linha traz a tarefa com <code>nome_projeto</code>, <code>nome_atividade</code>, <code>nome_responsavel</code>, <code>auxiliares</code> (nomes), <code>nivel</code> (1 a 3), <code>qtd_subtarefas</code>, <code>aguardando</code> (S/N), <code>atrasada</code> (S/N), <code>dias_atraso</code>, <code>pode_alterar</code> e <code>pode_concluir</code>.<br><br>
            Tarefas do CRM (oportunidade; lead na etapa 4): com a 190.01 aparecem as das oportunidades de empresas liberadas ao usuário; o participante (responsável, auxiliar, interessado ou quem criou) sempre vê as dele. Exige 1045.01 ou 190.01. Cada linha traz também <code>origem</code> (P projeto, O oportunidade, L lead), <code>origem_texto</code>, <code>crm_tipo</code>, <code>crm_id</code>, <code>nome_crm</code> e <code>crm_link</code>.<br><br>
            <b>Exemplo</b> — minhas tarefas abertas: <code>GET /projeto_tarefa?minhas=1&situacao=abertas</code>; tarefas de uma oportunidade: <code>GET /projeto_tarefa?crm_tipo=O&crm_id=15</code> (403 sem 190.01, 404 se a oportunidade não existe ou é de empresa não liberada)` */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular. Padrão: 0.' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima. Padrão: 100; -1 traz todos.' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{&quot;campo&quot;,&quot;ordem&quot;}]. Campos: estrutura (árvore, padrão), id, titulo, nome_projeto, nome_atividade, nome_responsavel, situacao, prioridade, inicio_previsto, fim_previsto, inicio_real, fim_real, horas_previstas, percentual, qtd_subtarefas, data_cadastro ou uma das colunas pedidas.' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras no título, no projeto ou no código (12, = código exato).' } */
        /* #swagger.parameters['projeto_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'P projeto, O oportunidade, L lead (lista separada por vírgula).' } */
        /* #swagger.parameters['crm_tipo'] = { in: 'query', type: 'string', description: 'O oportunidade, L lead, R recebimento ou G pagamento: só as tarefas desse registro do CRM, com crm_id.' } */
        /* #swagger.parameters['crm_id'] = { in: 'query', type: 'integer', description: 'Código do registro do CRM (com crm_tipo).' } */
        /* #swagger.parameters['oportunidade'] = { in: 'query', type: 'integer', description: 'Atalho para crm_tipo=O&crm_id=N.' } */
        /* #swagger.parameters['recebimento'] = { in: 'query', type: 'integer', description: 'Tarefas de um título a receber (crm_tipo=R): exige 102.01 e o título visível.' } */
        /* #swagger.parameters['pagamento'] = { in: 'query', type: 'integer', description: 'Tarefas de um título a pagar (crm_tipo=G): exige 115.01 e o título visível.' } */
        /* #swagger.parameters['atividade_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['responsavel_id'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['pessoa_id'] = { in: 'query', type: 'integer', description: 'Responsável ou auxiliar (com papel=R/A/I, só esse papel).' } */
        /* #swagger.parameters['minhas'] = { in: 'query', type: 'string', description: '1 = o próprio usuário como pessoa_id.' } */
        /* #swagger.parameters['papel'] = { in: 'query', type: 'string', description: 'R responsável, A auxiliar, I interessado; vazio = responsável ou auxiliar.' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'abertas ou lista A,E,I,R,C,X.' } */
        /* #swagger.parameters['prioridade'] = { in: 'query', type: 'integer', description: '1 baixa, 2 normal, 3 alta, 4 urgente.' } */
        /* #swagger.parameters['prazo'] = { in: 'query', type: 'string', description: 'vencidas, hoje, semana ou sem_prazo (só abertas).' } */
        /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'T tarefa ou M marco.' } */
        /* #swagger.parameters['exceto_id'] = { in: 'query', type: 'integer', description: 'Sem esta tarefa e suas subtarefas (busca de tarefa-mãe e predecessora).' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON; catálogo em GET /projeto_tarefa/filtros). 422 se inválido.' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 devolve só { total }.' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (catálogo em grid_preferencia/projeto_tarefas).' } */
        /* #swagger.parameters['visao'] = { in: 'query', type: 'string', description: 'quadro: visão Quadro (Kanban), concluídas só dos últimos 30 dias. Use também ordem=[{&quot;campo&quot;:&quot;prazo_prioridade&quot;}] (prazo e prioridade).' } */
        /* #swagger.parameters['periodo_inicio'] = { in: 'query', type: 'string', description: 'Calendário: só tarefas com prazo cujo período (início previsto até o prazo) toca o período pedido (AAAA-MM-DD).' } */
        /* #swagger.parameters['periodo_fim'] = { in: 'query', type: 'string', description: 'Calendário: fim do período (AAAA-MM-DD).' } */
	tarefa.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado das tarefas: <code>campos</code> (com as opções de tipo, situação e prioridade) e <code>atalhos</code>.` */
	tarefa.filtros(req, res);
});

/* GET feriados do calendário */
router.get('/feriados', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Feriados ativos (administrativos) do cadastro de feriados no período, para sombrear o calendário das tarefas (os mesmos do cronograma). Exige 1045.01.<br><br>
            <b>Exemplo</b>: <code>GET /projeto_tarefa/feriados?inicio=2026-12-01&fim=2026-12-31</code> → <code>[{ empresa, descricao, inicio, fim }]</code>` */
        /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Início do período (AAAA-MM-DD).' } */
        /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Fim do período (AAAA-MM-DD), até 400 dias depois do início.' } */
	visoes.feriados(req, res);
});

/* GET resumo das tarefas de um registro do CRM */
router.get('/crm/:tipo/:id/resumo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Tarefas de um registro (tipo O oportunidade, L lead, R título a receber ou G título a pagar) para a prévia e o card da tela: <code>{ registro: { tipo, id, descricao, empresa, rotulo, link }, total, tarefas_abertas, tarefas_atrasadas, proxima_tarefa: { codigo, titulo, prazo } | null, pode_criar, nova_tarefa }</code>. A próxima é a aberta de menor prazo (sem prazo por último), depois a de maior prioridade.<br><br>
            Exige 190.01 na oportunidade, 191.01 no lead, 102.01 no recebimento e 115.01 no pagamento (403); 404 se o registro não existe ou o usuário não o vê; 422 se a base ainda não tem as colunas do CRM.<br><br>
            <b>Exemplo</b>: <code>GET /projeto_tarefa/crm/O/15/resumo</code>` */
	tarefa.crmResumo(req, res);
});

/* GET prévia */
router.get('/:id/resumo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Prévia da tarefa na listagem: a tarefa (como no GET /:id) e os últimos 8 eventos da linha do tempo. Exige 1045.01 (tarefa de oportunidade: 190.01 ou participar da tarefa); 404 para tarefa de projeto de que o usuário não participa ou de oportunidade de empresa não liberada.` */
	tarefa.resumo(req, res);
});

/* GET linha do tempo */
router.get('/:id/linha_do_tempo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Linha do tempo da tarefa, do mais recente para o mais antigo: eventos automáticos (<code>tipo</code> E) e comentários (C).<br><br>
            <code>{ data: [{ id, tipo, evento, texto, usuario_id, nome_usuario, data_hora, editado_em, anexos: [{ id, nome, mime, tamanho, miniatura, largura, altura }], mencoes: [{ codigo, nome }], pode_editar, pode_apagar }], horas_edicao }</code>. Exige 1045.01.` */
	tarefa.linhaDoTempo(req, res);
});

/* GET quem pode ser mencionado */
router.get('/:id/mencionaveis', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Participantes ativos do projeto da tarefa (gerente, interessados do projeto e pessoas das tarefas), que podem ser mencionados com @ nos comentários. Exige 1045.01.` */
	comentario.mencionaveis(req, res);
});

/* POST comentário */
router.post('/:id/comentarios', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Inclui um comentário na linha do tempo: JSON <code>{ texto, mencoes: [códigos] }</code> ou multipart com os campos <code>texto</code>, <code>mencoes</code> (JSON) e os arquivos em <code>arquivos</code> (até 10, 20 MB cada; imagens reduzidas a 2560 px com miniatura).<br><br>
            Exige 1045.01 e ver a tarefa. Menção só de participantes do projeto (422). Avisa no sino os mencionados e o responsável, os auxiliares e os interessados da tarefa.` */
	comentario.criar(req, res);
});

/* PUT comentário */
router.put('/:id/comentarios/:registro', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera o texto e as menções <code>{ texto, mencoes }</code>. Só o autor, nas primeiras 24 horas (403 depois). Avisa só as menções novas.` */
	comentario.alterar(req, res);
});

/* DELETE comentário */
router.delete('/:id/comentarios/:registro', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Apaga o comentário e os arquivos dele. O autor nas primeiras 24 horas; depois, o responsável do projeto ou um supervisor.` */
	comentario.apagar(req, res);
});

/* GET arquivo de um comentário */
router.get('/:id/anexos/:anexo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `O arquivo de um comentário (exige 1045.01 e ver a tarefa). <code>?miniatura=1</code> traz a miniatura da imagem; <code>?baixar=1</code> responde como download.` */
	comentario.anexo(req, res);
});

/* GET tarefa */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `A tarefa com nomes, <code>auxiliares</code> e <code>interessados</code> ([{ codigo, nome, horas_alocadas }]), <code>predecessoras</code>, <code>sucessoras</code>, <code>subtarefas</code>, <code>versao</code>, <code>pode_alterar</code>, <code>pode_concluir</code> e <code>papeis</code> do usuário (R responsável, A auxiliar, I interessado, C criador, G gerente do projeto). Exige 1045.01 (tarefa de oportunidade: 190.01 ou participar da tarefa); 404 para tarefa de projeto de que o usuário não participa ou de oportunidade de empresa não liberada.` */
	tarefa.read(req, res);
});

/* POST tarefa */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma tarefa, subtarefa ou marco.<br><br>
            <b>Corpo:</b> titulo (até 200), tipo (T ou M), projeto_id <b>ou</b> oportunidade, lead, recebimento ou pagamento (ou crm_tipo + crm_id), atividade_id, pai_id (tarefa-mãe: o projeto e a atividade vêm dela; até 3 níveis), descricao, responsavel_id, auxiliares ([{ colaborador_id, horas_alocadas }]), interessados ([colaborador_id]), prioridade (1–4), situacao (A, E, I, R, C, X), inicio_previsto, fim_previsto, inicio_real, fim_real (AAAA-MM-DD), horas_previstas, percentual (0–100), dependencias ([{ predecessora_id, tipo: TI|II|TT|IT, defasagem_dias }]).<br><br>
            Tarefa de projeto: exige 1045.02 (403) e participar do projeto (ou 1045.07). Tarefa da oportunidade: exige 190.03 (403) e a oportunidade de empresa liberada (404); só o básico (título, descrição, responsável, auxiliares e interessados, prazo, prioridade, situação, subtarefas): atividade, marco, predecessoras, horas e portal do cliente respondem 422, assim como projeto e oportunidade juntos ou nenhum dos dois. Tarefa de título segue as mesmas regras, com 102.28 (recebimento) ou 115.19 (pagamento). Subtarefa herda o dono da tarefa-mãe. 422 com a lista dos problemas (projeto inativo, colaborador inexistente ou inativo, datas, ciclo de dependências, nível...). Avisa no sino o responsável, os auxiliares e os interessados. Registrado no log de auditoria e na linha do tempo.` */
	tarefa.create(req, res);
});

/* POST tarefas de vários títulos */
router.post('/titulos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma tarefa para cada título a receber ou a pagar marcado (até 100), com o mesmo responsável, prazo e prioridade.<br><br>
            <b>Corpo:</b> <code>{ tipo: 'R' (recebimento) ou 'G' (pagamento), titulos: [códigos], responsavel_id, inicio_previsto, fim_previsto, prioridade, titulo, descricao, historico }</code>. Sem titulo, usa "Recebimento" ou "Pagamento" e o documento; a descrição recebe o texto informado e o histórico do título (historico: false tira o histórico).<br><br>
            Exige 102.01 e 102.28, ou 115.01 e 115.19 (403). Tudo ou nada: 404 com um título que o usuário não vê, 422 com dado inválido ou mais de 100 títulos. Resposta 201: <code>{ message, tarefas: [códigos] }</code>.` */
	tarefa.criarDosTitulos(req, res);
});

/* PUT situação */
router.put('/:id/situacao', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Muda só a situação: <code>{ situacao, versao }</code>. Mesmas regras da alteração (concluir e cancelar não valem para o auxiliar; não conclui com subtarefa aberta). Na tarefa de título, o responsável muda a situação mesmo sem a 102.28 ou a 115.19.` */
	tarefa.situacao(req, res);
});

/* PUT ordem */
router.put('/:id/mover', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Sobe ou desce a tarefa entre as irmãs (mesma mãe e atividade): <code>{ direcao: 'cima' | 'baixo' }</code>. Exige 1045.03 e direito de alterar a tarefa.` */
	tarefa.mover(req, res);
});

/* PUT tarefa */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Altera a tarefa (mesmo corpo do POST, mais <code>versao</code> lida). Campo ou lista que não vem fica como está.<br><br>
            Tarefa de projeto: exige 1045.03 e ser responsável, auxiliar, criador ou responsável do projeto (ou 1045.06). Tarefa da oportunidade: 190.03 e a oportunidade visível (o dono não muda). Concluir e cancelar não valem para o auxiliar. 409 se outra pessoa gravou depois da leitura; 422 com a lista.` */
	tarefa.update(req, res);
});

/* DELETE tarefa */
router.delete('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Geral'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove uma ou mais tarefas (códigos separados por vírgula), com as subtarefas, pessoas, dependências e linha do tempo. Exige 1045.04 (tarefas de projeto) ou 190.03 (tarefas de oportunidade); tudo ou nada (403 se não puder alterar alguma).` */
	tarefa.delete(req, res);
});

module.exports = router;
