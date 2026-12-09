const { QueryTypes } = require('sequelize');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const notificacao = require('../../utils/notificacao');
const cronograma = require('../../utils/cronograma');
const capacidadeEquipe = require('../../utils/capacidade_equipe');
const T = require('./projeto_tarefa')._interno;
const F = require('./projeto_tarefa_filtros');

/*
 * Projetos > Cronograma (Gantt) — gestão de projetos, etapa 4 (decisões em docs/projetos/gestao_projetos_decisoes.md).
 *   GET  /projeto_cronograma/:projeto                 tarefas, dependências, folga e caminho crítico, linha de base
 *   GET  /projeto_cronograma/:projeto/equipe          pessoas do projeto com capacidade e carga por dia (todos os projetos)
 *   POST /projeto_cronograma/:projeto/simular         prévia de mudar o prazo de uma tarefa (sucessoras empurradas)
 *   POST /projeto_cronograma/:projeto/aplicar         grava a prévia confirmada (tudo ou nada)
 *   POST /projeto_cronograma/:projeto/linha_base      grava a linha de base (1023.07)
 *   DELETE /projeto_cronograma/:projeto/linha_base/:n exclui uma linha de base (1023.07)
 * Quem vê: 1045.01 e o projeto visível (as mesmas regras das tarefas). Quem muda prazos: o direito de alterar cada
 * tarefa movida (1045.03 com papel na tarefa, ou 1045.06); sem direito em alguma, nada é gravado.
 */

const { consultar, executar, PUB, db, agora, dataTexto, dataBr } = T;
const PERM_LINHA_BASE = '1023.07';
const CAMINHO_LINHA_BASE = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Financeiro &gt; Cadastros &gt; 1023 - Projetos (obras) &gt; Marcar Linha de base (1023.07)';
const LOG_LB = { tabela: 'projeto_linha_base', entidade: 'Linha de base do projeto', rotulos: { projeto: 'Projeto', numero: 'Número', descricao: 'Descrição', tarefas: 'Tarefas na foto' } };

const erro500 = (res, erro, texto) => { console.error(`${texto}:`, erro); return res.status(500).json({ message: `${texto}.` }); };

/** Projeto visível ao usuário (ou null) e o acesso dele às tarefas. */
async function projetoDoPedido(req, res) {
	if (!(await helper.verificarPermissao(T.PERMISSAO.consultar, req.userId))) { T.semPermissao(res, 'consultar', 'Consultar (1045.01)'); return null; }
	const projeto = Number(helper.verificarDecodificarPk(req.params.projeto)) || 0;
	const ac = await T.acesso(req);
	const [p] = projeto ? await consultar(`SELECT p.ID_PROJETO id, TRIM(p.DESCRICAO) nome, p.LIG_ID_RESPONSAVEL gerente_id, IF(p.ATIVO = 'N', 'N', 'S') ativo,
			DATE_FORMAT(p.DATA_INICIO_ESTIMADO, '%Y-%m-%d') inicio_estimado, DATE_FORMAT(p.DATA_FIM_ESTIMADO, '%Y-%m-%d') fim_estimado,
			(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = p.LIG_ID_RESPONSAVEL) nome_gerente
		FROM ${PUB()}.projeto p WHERE p.ID_PROJETO = :projeto`, { projeto }) : [];
	if (!p || !(await T.projetoVisivel(ac, p.id))) { res.status(404).json({ message: `Projeto ${req.params.projeto} não encontrado (ou você não participa dele).` }); return null; }
	return { projeto: p, ac };
}

/** Tarefas do projeto na ordem da árvore, com as pessoas (para os direitos) e as dependências. */
async function lerTarefas(projetoId, transaction) {
	const tarefas = await consultar(`SELECT t.ID id, t.PAI_ID pai_id, t.TIPO tipo, TRIM(t.TITULO) titulo, t.SITUACAO situacao, t.PRIORIDADE prioridade,
			t.ATIVIDADE_ID atividade_id, ${F.NOME.atividade()} nome_atividade, t.RESPONSAVEL_ID responsavel_id, ${F.NOME.responsavel()} nome_responsavel,
			t.USUARIO_ID usuario_id, t.INICIO_PREVISTO inicio_previsto, t.FIM_PREVISTO fim_previsto, t.INICIO_REAL inicio_real, t.FIM_REAL fim_real,
			t.HORAS_PREVISTAS horas_previstas, t.PERCENTUAL percentual, t.VERSAO versao, ${F.NOME.nivel()} nivel, ${F.NOME.subtarefas()} qtd_subtarefas,
			${F.ATRASADA} atrasada, ${F.ESTRUTURA} estrutura
		FROM ${PUB()}.projeto_tarefa t ${F.JUNCAO_ESTRUTURA()} WHERE t.PROJETO_ID = :projeto ORDER BY estrutura`, { projeto: projetoId }, transaction);
	const ids = tarefas.map((t) => t.id);
	const pessoas = ids.length ? await consultar(`SELECT pp.TAREFA_ID tarefa, pp.COLABORADOR_ID codigo, pp.PAPEL papel, pp.HORAS_ALOCADAS horas,
			COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) nome
		FROM ${PUB()}.projeto_tarefa_pessoa pp LEFT JOIN ${PUB()}.cad_vend v ON v.CODIGO = pp.COLABORADOR_ID WHERE pp.TAREFA_ID IN (:ids)`, { ids }, transaction) : [];
	const dependencias = ids.length ? await consultar(`SELECT d.TAREFA_ID tarefa_id, d.PREDECESSORA_ID predecessora_id, d.TIPO tipo, d.DEFASAGEM_DIAS defasagem_dias
		FROM ${PUB()}.projeto_tarefa_dependencia d WHERE d.TAREFA_ID IN (:ids)`, { ids }, transaction) : [];
	for (const t of tarefas) {
		['inicio_previsto', 'fim_previsto', 'inicio_real', 'fim_real'].forEach((c) => { t[c] = dataTexto(t[c]); });
		t.auxiliares = pessoas.filter((p) => Number(p.tarefa) === Number(t.id) && p.papel === 'A').map((p) => ({ codigo: Number(p.codigo), nome: p.nome || `Colaborador ${p.codigo}`, horas_alocadas: p.horas === null ? null : Number(p.horas) }));
		t.interessados = pessoas.filter((p) => Number(p.tarefa) === Number(t.id) && p.papel === 'I').map((p) => ({ codigo: Number(p.codigo), nome: p.nome }));
		t.horas_previstas = t.horas_previstas === null ? null : Number(t.horas_previstas);
		t.percentual = Number(t.percentual) || 0;
		t.qtd_subtarefas = Number(t.qtd_subtarefas) || 0;
		delete t.estrutura;
	}
	return { tarefas, dependencias: dependencias.map((d) => ({ ...d, defasagem_dias: Number(d.defasagem_dias) || 0 })) };
}

async function linhasBase(projetoId) {
	return consultar(`SELECT b.NUMERO numero, b.DESCRICAO descricao, DATE_FORMAT(b.DATA_CADASTRO, '%Y-%m-%d %H:%i') data,
			(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), TRIM(v.APELIDO)) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = b.USUARIO_ID) nome_usuario,
			(SELECT COUNT(*) FROM ${PUB()}.projeto_linha_base_tarefa x WHERE x.LINHA_BASE_ID = b.ID) tarefas
		FROM ${PUB()}.projeto_linha_base b WHERE b.PROJETO_ID = :projeto ORDER BY b.NUMERO DESC`, { projeto: projetoId });
}

/** GET /projeto_cronograma/:projeto?linha_base=N (padrão: a última; 0 = nenhuma) */
module.exports.ler = async function (req, res) {
	try {
		const ctx = await projetoDoPedido(req, res);
		if (!ctx) return undefined;
		const { projeto, ac } = ctx;
		const { tarefas, dependencias } = await lerTarefas(projeto.id);
		const bases = await linhasBase(projeto.id);
		const pedida = req.query.linha_base === undefined || req.query.linha_base === '' ? (bases[0] ? Number(bases[0].numero) : 0) : Number(req.query.linha_base) || 0;
		const base = pedida ? await consultar(`SELECT x.TAREFA_ID id, x.TIPO tipo, DATE_FORMAT(x.INICIO_PREVISTO, '%Y-%m-%d') inicio, DATE_FORMAT(x.FIM_PREVISTO, '%Y-%m-%d') fim, x.HORAS_PREVISTAS horas
			FROM ${PUB()}.projeto_linha_base_tarefa x JOIN ${PUB()}.projeto_linha_base b ON b.ID = x.LINHA_BASE_ID WHERE b.PROJETO_ID = :projeto AND b.NUMERO = :numero`,
		{ projeto: projeto.id, numero: pedida }) : [];
		const porBase = new Map(base.map((b) => [Number(b.id), b]));
		const critico = cronograma.caminhoCritico(tarefas, dependencias);
		const lista = tarefas.map((t) => {
			const b = porBase.get(Number(t.id));
			const c = critico.get(Number(t.id));
			const dono = [t.responsavel_id, t.usuario_id, projeto.gerente_id].some((x) => Number(x) === ac.eu) || t.auxiliares.some((a) => a.codigo === ac.eu);
			return {
				...t,
				base: b ? { inicio: b.inicio, fim: b.fim, horas: b.horas === null ? null : Number(b.horas) } : null,
				desvio_dias: b && b.fim && t.fim_previsto ? cronograma.paraDia(t.fim_previsto) - cronograma.paraDia(b.fim) : null,
				folga: c ? c.folga : null,
				critica: c ? c.critica : false,
				pode_alterar: ac.alterar && (ac.outros || dono),
			};
		});
		const datas = lista.flatMap((t) => [t.inicio_previsto, t.fim_previsto, t.base && t.base.inicio, t.base && t.base.fim]).filter(Boolean).sort();
		const inicio = datas[0] || projeto.inicio_estimado || agora().slice(0, 10);
		const fim = datas[datas.length - 1] || projeto.fim_estimado || inicio;
		const feriados = await capacidadeEquipe.feriadosDoPeriodo(inicio, cronograma.paraData(cronograma.paraDia(fim) + 120));
		const atividades = [];
		for (const t of lista) if (t.atividade_id && !atividades.some((a) => a.id === Number(t.atividade_id))) atividades.push({ id: Number(t.atividade_id), nome: t.nome_atividade || `Atividade ${t.atividade_id}` });
		res.json({
			projeto,
			periodo: { inicio, fim },
			tarefas: lista,
			dependencias,
			atividades,
			linhas_base: bases.map((b) => ({ ...b, numero: Number(b.numero), tarefas: Number(b.tarefas) })),
			linha_base: pedida || null,
			feriados,
			hoje: agora().slice(0, 10),
			permissoes: {
				alterar: ac.alterar,
				linha_base: !!(ac.supervisor || (await helper.verificarPermissao(PERM_LINHA_BASE, req.userId))),
				relatorios: !!(ac.supervisor || (await helper.verificarPermissao(T.PERMISSAO.relatorios, req.userId))),
			},
		});
	} catch (erro) {
		return erro500(res, erro, 'Erro ao carregar o cronograma do projeto');
	}
};

/** Lê a pedida: { tarefa_id, inicio, fim } → simulação sobre as tarefas atuais do projeto. */
function lerPedido(body) {
	return { tarefa: Number(body.tarefa_id) || 0, inicio: T.dataTexto(body.inicio) || null, fim: T.dataTexto(body.fim) || null };
}

/** Direito de alterar cada tarefa movida (as mães são recalculadas e não contam). */
function semDireitoEm(alteracoes, tarefas, projeto, ac) {
	const porId = new Map(tarefas.map((t) => [Number(t.id), t]));
	return alteracoes.filter((a) => a.papel !== 'mae').map((a) => porId.get(a.id)).filter((t) => {
		if (!ac.alterar) return true;
		if (ac.outros) return false;
		const dono = [t.responsavel_id, t.usuario_id, projeto.gerente_id].some((x) => Number(x) === ac.eu) || t.auxiliares.some((x) => x.codigo === ac.eu);
		return !dono;
	});
}

const descreverSemDireito = (lista) => lista.map((t) => `${t.id} - ${t.titulo}${t.nome_responsavel ? ` (responsável: ${String(t.nome_responsavel).trim()})` : ''}`);

/** POST /projeto_cronograma/:projeto/simular */
module.exports.simular = async function (req, res) {
	try {
		const ctx = await projetoDoPedido(req, res);
		if (!ctx) return undefined;
		const { projeto, ac } = ctx;
		const pedido = lerPedido(req.body || {});
		const { tarefas, dependencias } = await lerTarefas(projeto.id);
		const r = cronograma.simular(tarefas, dependencias, pedido.tarefa, pedido.inicio, pedido.fim);
		if (r.erros.length) return res.status(422).json({ message: r.erros.join('<br>'), erros: r.erros });
		const bloqueadas = descreverSemDireito(semDireitoEm(r.alteracoes, tarefas, projeto, ac));
		res.json({ ...r, bloqueadas });
	} catch (erro) {
		return erro500(res, erro, 'Erro ao calcular a prévia do cronograma');
	}
};

const chave = (lista) => lista.filter((a) => a.papel !== 'mae').map((a) => `${a.id}:${a.inicio}:${a.fim}`).sort().join('|');

/**
 * POST /projeto_cronograma/:projeto/aplicar — { tarefa_id, inicio, fim, versao, previa: [{ id, inicio, fim }] }.
 * Recalcula a prévia e grava só se ela for a mesma confirmada (409 "previa" quando o cronograma mudou no meio).
 */
module.exports.aplicar = async function (req, res) {
	try {
		const ctx = await projetoDoPedido(req, res);
		if (!ctx) return undefined;
		const { projeto, ac } = ctx;
		if (!ac.alterar) return T.semPermissao(res, 'alterar', 'Alterar (1045.03)');
		const body = req.body || {};
		const pedido = lerPedido(body);
		const { tarefas, dependencias } = await lerTarefas(projeto.id);
		const alvo = tarefas.find((t) => Number(t.id) === pedido.tarefa);
		if (alvo && body.versao !== undefined && body.versao !== null && body.versao !== '' && Number(body.versao) !== Number(alvo.versao)) {
			return res.status(409).json({ codigo: 'versao', message: 'A tarefa foi alterada por outra pessoa depois que o cronograma foi aberto. O cronograma vai ser recarregado: arraste de novo.' });
		}
		const r = cronograma.simular(tarefas, dependencias, pedido.tarefa, pedido.inicio, pedido.fim);
		if (r.erros.length) return res.status(422).json({ message: r.erros.join('<br>'), erros: r.erros });
		const confirmada = Array.isArray(body.previa) ? body.previa.map((a) => ({ ...a, id: Number(a.id), papel: a.papel || 'x' })) : null;
		if (confirmada && chave(confirmada) !== chave(r.alteracoes)) {
			return res.status(409).json({ codigo: 'previa', message: 'O cronograma mudou depois da prévia (outra pessoa alterou alguma tarefa). Veja a nova prévia antes de confirmar.', ...r });
		}
		const bloqueadas = semDireitoEm(r.alteracoes, tarefas, projeto, ac);
		if (bloqueadas.length) {
			const lista = descreverSemDireito(bloqueadas);
			return res.status(403).json({
				message: `Nada foi alterado: a mudança desloca tarefas que você não pode alterar.<br>${lista.join('<br>')}<br><br><b>Peça ao responsável delas, ao responsável do projeto ou a quem tem a liberação no caminho:</b><br><small>${T.CAMINHO_PERMISSAO} &gt; Marcar Alterar tarefas de outros (1045.06)</small>`,
				erros: lista,
			});
		}
		const movidas = r.alteracoes.filter((a) => a.papel !== 'mae');
		if (!movidas.length) return res.json({ message: 'Nada mudou.', alteracoes: [] });
		const antes = new Map();
		for (const a of movidas) antes.set(a.id, await T.carregar(a.id));
		const maes = new Set();
		await db.transaction(async (transaction) => {
			for (const a of movidas) {
				const t = antes.get(a.id);
				const [, afetadas] = await executar(`UPDATE ${PUB()}.projeto_tarefa SET INICIO_PREVISTO = :inicio, FIM_PREVISTO = :fim, ALTERADO_POR = :eu,
						DATA_ALTERACAO = :agora, VERSAO = VERSAO + 1 WHERE ID = :id AND VERSAO = :versao`,
				{ inicio: a.inicio, fim: a.fim, eu: ac.eu, agora: agora(), id: a.id, versao: t.versao }, transaction);
				if (afetadas === 0) throw Object.assign(new Error('versao'), { versao: true });
				if (t.pai_id) maes.add(Number(t.pai_id));
				const porque = a.papel === 'movida' ? 'arrastada no cronograma' : `deslocada pelo cronograma: ${a.motivo.toLowerCase()}`;
				await T.registrarEvento(req, t, 'prazo', `Prazo previsto: ${dataBr(a.inicio_antes) || '?'} a ${dataBr(a.fim_antes) || '?'} → ${dataBr(a.inicio)} a ${dataBr(a.fim)} (${porque})`,
					{ inicio_antes: a.inicio_antes, fim_antes: a.fim_antes, inicio: a.inicio, fim: a.fim, origem: 'cronograma', predecessora: a.predecessora }, transaction);
			}
			for (const m of maes) await T.recalcularMae(m, transaction, req);
		});
		const alvoNome = `${alvo.id} - ${alvo.titulo}`;
		for (const a of movidas) {
			const depois = await T.carregar(a.id);
			await auditoria.registrar(req, { ...T.LOG, registroId: a.id, acao: 'A', antes: T.paraLog(antes.get(a.id)), depois: T.paraLog(depois),
				descricao: `${T.rotulo(depois)} (${a.papel === 'movida' ? 'prazo mudado no cronograma' : `deslocada no cronograma pela tarefa ${alvoNome}`})` });
			if (a.papel === 'sucessora') {
				const msg = `O prazo passou de ${dataBr(a.inicio_antes)} a ${dataBr(a.fim_antes)} para ${dataBr(a.inicio)} a ${dataBr(a.fim)}, porque a tarefa ${alvoNome}, que vem antes, mudou. Projeto ${projeto.id} - ${projeto.nome}.`;
				const avisados = new Set([Number(depois.responsavel_id), ...(depois.auxiliares || []).map((p) => Number(p.codigo))]);
				for (const pessoa of avisados) await T.avisar(pessoa, req, depois, `Prazo deslocado: ${depois.tipo === 'M' ? 'Marco' : 'Tarefa'} ${depois.id} - ${depois.titulo}`, msg);
			}
		}
		res.json({ message: movidas.length === 1 ? 'Prazo alterado.' : `Prazos alterados: ${movidas.length} tarefas.`, alteracoes: r.alteracoes });
	} catch (erro) {
		if (erro && erro.versao) return res.status(409).json({ codigo: 'versao', message: 'Alguma tarefa foi alterada por outra pessoa agora mesmo. Nada foi gravado: o cronograma vai ser recarregado.' });
		return erro500(res, erro, 'Erro ao gravar o cronograma. Nada foi gravado');
	}
};

async function podeLinhaBase(req, res, ac) {
	if (ac.supervisor || (await helper.verificarPermissao(PERM_LINHA_BASE, req.userId))) return true;
	res.status(403).json({ message: `Você não tem permissão para gravar ou excluir a linha de base do projeto.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO_LINHA_BASE}</small>` });
	return false;
}

/** POST /projeto_cronograma/:projeto/linha_base — { descricao } */
module.exports.gravarLinhaBase = async function (req, res) {
	try {
		const ctx = await projetoDoPedido(req, res);
		if (!ctx) return undefined;
		const { projeto, ac } = ctx;
		if (!(await podeLinhaBase(req, res, ac))) return undefined;
		const descricao = String((req.body || {}).descricao || '').trim();
		if (descricao.length > 200) return res.status(422).json({ message: 'Descrição: no máximo 200 caracteres.', erros: ['Descrição: no máximo 200 caracteres.'] });
		const { tarefas } = await lerTarefas(projeto.id);
		const comPrazo = tarefas.filter((t) => t.inicio_previsto || t.fim_previsto);
		if (!comPrazo.length) return res.status(422).json({ message: 'O projeto ainda não tem tarefas com prazo: não há o que guardar na linha de base.', erros: ['Sem tarefas com prazo'] });
		let numero = 0;
		await db.transaction(async (transaction) => {
			const [{ proximo }] = await consultar(`SELECT COALESCE(MAX(NUMERO), 0) + 1 proximo FROM ${PUB()}.projeto_linha_base WHERE PROJETO_ID = :projeto FOR UPDATE`, { projeto: projeto.id }, transaction);
			numero = Number(proximo);
			const [id] = await executar(`INSERT INTO ${PUB()}.projeto_linha_base (PROJETO_ID, NUMERO, DESCRICAO, USUARIO_ID, DATA_CADASTRO) VALUES (:projeto, :numero, :descricao, :eu, :agora)`,
				{ projeto: projeto.id, numero, descricao, eu: ac.eu, agora: agora() }, transaction, QueryTypes.INSERT);
			for (const t of tarefas) {
				await executar(`INSERT INTO ${PUB()}.projeto_linha_base_tarefa (LINHA_BASE_ID, TAREFA_ID, TIPO, INICIO_PREVISTO, FIM_PREVISTO, HORAS_PREVISTAS)
					VALUES (:lb, :tarefa, :tipo, :inicio, :fim, :horas)`, { lb: id, tarefa: t.id, tipo: t.tipo, inicio: t.inicio_previsto, fim: t.fim_previsto, horas: t.horas_previstas }, transaction, QueryTypes.INSERT);
			}
		});
		const nome = `Linha de base ${numero} do projeto ${projeto.id} - ${projeto.nome}`;
		await auditoria.registrar(req, { ...LOG_LB, registroId: projeto.id, acao: 'I', depois: { projeto: `${projeto.id} - ${projeto.nome}`, numero: String(numero), descricao, tarefas: String(tarefas.length) }, descricao: nome });
		res.status(201).json({ message: `Linha de base ${numero} gravada com ${tarefas.length} tarefa(s).`, numero });
	} catch (erro) {
		return erro500(res, erro, 'Erro ao gravar a linha de base');
	}
};

/** DELETE /projeto_cronograma/:projeto/linha_base/:numero */
module.exports.excluirLinhaBase = async function (req, res) {
	try {
		const ctx = await projetoDoPedido(req, res);
		if (!ctx) return undefined;
		const { projeto, ac } = ctx;
		if (!(await podeLinhaBase(req, res, ac))) return undefined;
		const numero = Number(req.params.numero) || 0;
		const [b] = await consultar(`SELECT ID id, DESCRICAO descricao, (SELECT COUNT(*) FROM ${PUB()}.projeto_linha_base_tarefa x WHERE x.LINHA_BASE_ID = b.ID) tarefas
			FROM ${PUB()}.projeto_linha_base b WHERE PROJETO_ID = :projeto AND NUMERO = :numero`, { projeto: projeto.id, numero });
		if (!b) return res.status(404).json({ message: `Linha de base ${numero} não encontrada.` });
		await executar(`DELETE FROM ${PUB()}.projeto_linha_base WHERE ID = :id`, { id: b.id }, undefined, QueryTypes.DELETE);
		await auditoria.registrar(req, { ...LOG_LB, registroId: projeto.id, acao: 'E', antes: { projeto: `${projeto.id} - ${projeto.nome}`, numero: String(numero), descricao: b.descricao, tarefas: String(b.tarefas) },
			descricao: `Linha de base ${numero} do projeto ${projeto.id} - ${projeto.nome}` });
		res.json({ message: `Linha de base ${numero} excluída.` });
	} catch (erro) {
		return erro500(res, erro, 'Erro ao excluir a linha de base');
	}
};

/**
 * GET /projeto_cronograma/:projeto/equipe?inicio&fim — uma linha por pessoa do projeto (responsáveis e auxiliares das
 * tarefas), com capacidade, carga de todos os projetos e carga deste projeto por dia. Carga = horas que faltam
 * (previstas − apontadas) de hoje até o prazo (utils/capacidade_equipe.js; etapa 5, decisão 12): dias passados ficam
 * sem carga e as tarefas atrasadas caem em hoje. Cada tarefa da pessoa traz faltam (horas).
 */
module.exports.equipe = async function (req, res) {
	try {
		const ctx = await projetoDoPedido(req, res);
		if (!ctx) return undefined;
		const { projeto } = ctx;
		const { tarefas } = await lerTarefas(projeto.id);
		const datas = tarefas.flatMap((t) => [t.inicio_previsto, t.fim_previsto]).filter(Boolean).sort();
		let inicio = T.dataTexto(req.query.inicio) || datas[0] || agora().slice(0, 10);
		let fim = T.dataTexto(req.query.fim) || datas[datas.length - 1] || inicio;
		if (fim < inicio) [inicio, fim] = [fim, inicio];
		if (cronograma.paraDia(fim) - cronograma.paraDia(inicio) > 400) fim = cronograma.paraData(cronograma.paraDia(inicio) + 400);
		const pessoas = new Map();
		const incluir = (codigo, nome) => { if (Number(codigo) > 0 && !pessoas.has(Number(codigo))) pessoas.set(Number(codigo), { codigo: Number(codigo), nome: String(nome || '').trim() || `Colaborador ${codigo}`, tarefas: [] }); };
		for (const t of tarefas) {
			incluir(t.responsavel_id, t.nome_responsavel);
			t.auxiliares.forEach((a) => incluir(a.codigo, a.nome));
		}
		for (const t of tarefas) {
			if (t.qtd_subtarefas) continue;
			const somaAux = t.auxiliares.reduce((s, a) => s + (Number(a.horas_alocadas) || 0), 0);
			if (Number(t.responsavel_id) > 0) pessoas.get(Number(t.responsavel_id)).tarefas.push({ id: t.id, papel: 'R', horas: t.horas_previstas === null ? null : Math.max(0, t.horas_previstas - somaAux) });
			for (const a of t.auxiliares) pessoas.get(a.codigo).tarefas.push({ id: t.id, papel: 'A', horas: a.horas_alocadas });
		}
		const ids = [...pessoas.keys()];
		const [cap, detalhada] = await Promise.all([capacidadeEquipe.capacidade(ids, inicio, fim), capacidadeEquipe.cargaDetalhada(ids, inicio, fim)]);
		const carga = detalhada.dias;
		// Horas que faltam de cada pessoa em cada tarefa (previstas − apontadas; etapa 5, decisão 12)
		for (const p of pessoas.values()) {
			for (const x of p.tarefas) {
				const parte = detalhada.partes.find((y) => y.colaborador === p.codigo && y.tarefa === Number(x.id));
				x.faltam = parte ? Math.round((parte.faltam / 60) * 100) / 100 : 0;
				x.atrasada = parte ? parte.atrasada : false;
			}
		}
		const lista = [...pessoas.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map((p) => {
			const dias = [];
			for (const data of cronograma.dias(inicio, fim)) {
				const c = (cap.get(p.codigo) || new Map()).get(data) || { minutos: 0, jornada: 0, motivo: '' };
				const g = (carga.get(p.codigo) || new Map()).get(data) || { minutos: 0, tarefas: [] };
				const doProjeto = Math.round(g.tarefas.filter((x) => x.projeto_id === Number(projeto.id)).reduce((s, x) => s + x.minutos, 0));
				dias.push({ data, capacidade: c.minutos, jornada: c.jornada, motivo: c.motivo, carga: g.minutos, carga_projeto: doProjeto, outros_projetos: [...new Set(g.tarefas.filter((x) => x.projeto_id !== Number(projeto.id)).map((x) => x.projeto_id))].length });
			}
			return { ...p, dias };
		});
		res.json({ projeto, periodo: { inicio, fim }, pessoas: lista });
	} catch (erro) {
		return erro500(res, erro, 'Erro ao calcular a carga da equipe');
	}
};

module.exports._interno = { lerTarefas, semDireitoEm, chave };
