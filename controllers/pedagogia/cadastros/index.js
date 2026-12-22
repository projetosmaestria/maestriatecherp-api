const { QueryTypes } = require('sequelize');
const principal = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const auditoria = require('../../../utils/auditoria');
const { compilar, catalogoPublico, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');

/*
 * Cadastros da Pedagogia (módulo Pedagogia, menus Cursos, Disciplinas e Salas de Aula do SAX desktop: u_menupedagogico /
 * uMenuSax > Movimentações > Cursos): cursos, pacotes, sub-pacotes, disciplinas (com as aulas) e salas. Um só motor (listagem
 * com busca, filtros rápidos, filtro avançado, colunas escolhidas, detalhe, inclusão, alteração e exclusão com
 * auditoria e bloqueio por uso) e uma definição por cadastro em ./<cadastro>.js, no molde de controllers/ppcp/cadastros.
 *
 * Banco: ${prefixo}_pedagogico (sem conexão própria: o SQL vai pela conexão do principal, no mesmo servidor, como os
 * feriados em services/financeiro/feriado.js). Base sem o banco ou sem a tabela responde 503 com um aviso claro.
 *
 * O desktop grava o registro 0 "INDEFINIDO" em pacote e pacote_sub (ScriptAtualizacaoSQL_9.sql): é o "sem pacote" /
 * "sem sub-pacote" dos vínculos (as chaves estrangeiras apontam para ele). Ele nunca aparece nas listagens, não é
 * lido, alterado nem excluído por aqui (definição com zeroOculto).
 *
 * Definição: {
 *   chave, tela (filtros salvos e colunas), item (permissão), tabela, pk, alias, nome: { singular, plural, artigo },
 *   zeroOculto, somenteLeitura, select(), joins(), busca: { textos, codigos }, filtros: { param: (v) => [sql, repl] | null },
 *   ordenacoes, ordemPadrao, campos(), colunas(), atalhos, opcoes(ctx), datas: { cadastro, alteracao },
 *   montar(body, ctx) => { dados, listas? }, unico?: [{ colunas, mensagem, escopo?(dados) }],
 *   detalhar?(registro, ctx), gravarListas?(codigo, listas, ctx), usos(), semUso, rotulos, paraLog(r), descricao(r),
 *   preparar?(ctx) (antes de cada operação: confere algo da base, ex.: coluna criada por script),
 *   depoisDeGravar?(codigo, ctx, { novo, atual, dados, listas, req, transaction }) => extra (na mesma transação da
 *   gravação; o que devolve vai junto na resposta; erro com status 422 desfaz tudo e responde 422),
 *   linha?(registro) => registro (acerta cada linha da listagem antes de responder, ex.: telefones úteis),
 *   restricao?(req) => ' AND ...' (registro que pertence a uma empresa: só as liberadas ao usuário entram na listagem,
 *   e ler, alterar ou excluir uma de empresa não liberada responde 404)
 * }
 */

const PED = () => bancoEmpresa.banco('pedagogico');
const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const consultar = (sql, replacements = {}, transaction) => principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => principal.query(sql, { replacements, transaction });

const SEM_BANCO = 'O banco desta empresa não tem o cadastro de cursos (banco da Pedagogia). Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const codigoDoErro = (erro) => erro && ((erro.original && erro.original.code) || (erro.parent && erro.parent.code) || erro.code);
const semBanco = (erro) => ['ER_BAD_DB_ERROR', 'ER_NO_SUCH_TABLE'].includes(codigoDoErro(erro));

const hoje = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* ---------- validação dos campos (as mensagens listam tudo de uma vez) ---------- */

function validador(body = {}) {
	const problemas = [];
	const bruto = (campo) => (body[campo] === undefined || body[campo] === null ? '' : String(body[campo]).trim());
	const numero = (campo) => {
		const t = bruto(campo);
		if (t === '') return null;
		const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
		return Number.isFinite(n) ? n : NaN;
	};
	return {
		problemas,
		problema: (texto) => problemas.push(texto),
		bruto,
		/** Texto como o usuário digitou (sem forçar maiúsculas). */
		texto(campo, rotulo, { max = 100, obrigatorio = false } = {}) {
			const v = bruto(campo);
			if (obrigatorio && !v) problemas.push(`Informe ${rotulo}`);
			else if (v.length > max) problemas.push(`${primeira(rotulo)} deve ter até ${max} caracteres`);
			return v.slice(0, max);
		},
		inteiro(campo, rotulo, { min = 0, max = 2147483647, obrigatorio = false } = {}) {
			const n = numero(campo);
			if (n === null) {
				if (obrigatorio) problemas.push(`Informe ${rotulo}`);
				return 0;
			}
			if (!Number.isInteger(n) || n < min || n > max) {
				problemas.push(`${primeira(rotulo)} deve ser um número inteiro de ${min.toLocaleString('pt-BR')} a ${max.toLocaleString('pt-BR')}`);
				return 0;
			}
			return n;
		},
		sn: (campo, padrao = 'N') => (['S', 'N'].includes(bruto(campo)) ? bruto(campo) : padrao),
		opcao(campo, rotulo, opcoes, { obrigatorio = true, padrao = '' } = {}) {
			const v = bruto(campo);
			const achada = Object.keys(opcoes).find((o) => o.toUpperCase() === v.toUpperCase());
			if (achada) return achada;
			if (!v && padrao) return padrao;
			if (v || obrigatorio) problemas.push(`Escolha ${rotulo}`);
			return padrao;
		},
		lista: (campo) => (Array.isArray(body[campo]) ? body[campo] : []),
	};
}

const primeira = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const nenhum = (def) => (def.nome.artigo === 'a' ? 'Nenhuma' : 'Nenhum');
const excluido = (def) => (def.nome.artigo === 'a' ? 'excluída' : 'excluído');
const naoEncontrado = (def) => `${primeira(def.nome.singular)} não encontrad${def.nome.artigo}.`;
const ctx = () => ({ consultar, executar, PED: PED(), PRI: PRI(), PUB: PUB() });

/* ---------- consultas ---------- */

const de = (def) => `FROM ${PED()}.${def.tabela} ${def.alias} ${def.joins ? def.joins(ctx()) : ''}`;
const semZero = (def) => (def.zeroOculto ? `${def.alias}.${def.pk} <> 0` : '');

function saida(registro) {
	if (registro && registro.codigo !== undefined) registro.codigo = helper.verificarCodificarPk(registro.codigo);
	return registro;
}

async function detalhar(def, codigo, transaction, req) {
	if (def.zeroOculto && !Number(codigo)) return null;
	const restricao = def.restricao && req ? await def.restricao(req) : '';
	const [registro] = await consultar(`SELECT ${def.select(ctx())} ${de(def)} WHERE ${def.alias}.${def.pk} = :codigo ${restricao}`, { codigo }, transaction);
	if (!registro) return null;
	if (def.detalhar) await def.detalhar(registro, { ...ctx(), consultar: (s, r) => consultar(s, r, transaction) });
	return registro;
}

function lerOrdem(def, q, catalogo, chaves) {
	let campo = def.ordemPadrao;
	let direcao = 'ASC';
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		if (pedida && pedida.campo) {
			campo = pedida.campo;
			direcao = String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		}
	} catch (e) { /* ordem inválida: usa a padrão */ }
	const expressao = def.ordenacoes[campo] || colunasGrid.ordemDa(catalogo, chaves, campo) || def.ordenacoes[def.ordemPadrao];
	return `${expressao} ${direcao}, ${def.alias}.${def.pk} ASC`;
}

function criarControlador(def) {
	const LOG = { tabela: def.tabela, entidade: primeira(def.nome.singular), rotulos: def.rotulos, ignorar: def.ignorarNoLog || [] };
	const permitido = () => () => true;
	// Definição que precisa conferir algo da base antes de montar o SQL (ex.: coluna criada por script)
	const preparar = async () => { if (def.preparar) await def.preparar(ctx()); };

	// Erro comum: base sem o banco da Pedagogia vira 503 com o aviso; o resto, 500 com a mensagem da operação
	const falha = (res, erro, mensagem) => {
		if (semBanco(erro)) return res.status(503).json({ message: SEM_BANCO });
		// Regra da definição que só dá para conferir ao gravar (ex.: pré-pauta que não cabe nos horários da turma)
		if (erro && erro.status === 422) return res.status(422).json({ message: erro.message, erros: [erro.message] });
		console.error(`${mensagem}:`, erro);
		return res.status(500).json({ message: `${mensagem}.` });
	};

	/** GET /<recurso>/filtros — catálogo do filtro avançado, com as opções das listas e os filtros prontos. */
	async function filtros(req, res) {
		try {
			await preparar();
			const opcoes = def.opcoesFiltro ? await def.opcoesFiltro(ctx(), req) : {};
			const lista = catalogoPublico(def.campos(), permitido())
				.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
				.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
			res.json({ campos: lista, atalhos: def.atalhos || [] });
		} catch (erro) {
			falha(res, erro, 'Erro ao carregar os filtros avançados');
		}
	}

	/** GET /<recurso>/opcoes — listas que o formulário e os filtros da tela usam. */
	async function opcoes(req, res) {
		try {
			await preparar();
			res.json(def.opcoes ? await def.opcoes(ctx(), req) : {});
		} catch (erro) {
			falha(res, erro, 'Erro ao carregar as opções da tela');
		}
	}

	/** GET /<recurso>/ — listagem: texto, filtros rápidos, avancado, somente_total, colunas, ordem, offset, limit (-1 = todos). */
	async function index(req, res) {
		try {
			await preparar();
			const q = req.query;
			const where = [];
			const repl = {};
			if (semZero(def)) where.push(semZero(def));
			if (def.restricao) {
				const restricao = await def.restricao(req);
				if (restricao) where.push(restricao.replace(/^\s*AND\s+/i, ''));
			}

			const texto = String(q.texto || '').trim();
			if (texto) {
				const ou = def.busca.textos.map((c) => `${c} LIKE :texto`);
				repl.texto = `%${texto}%`;
				if (/^\d+$/.test(texto)) {
					repl.codigo_busca = Number(helper.verificarDecodificarPk(texto)) || 0;
					ou.push(...def.busca.codigos.map((c) => `${c} = :codigo_busca`));
				}
				where.push(`(${ou.join(' OR ')})`);
			}
			for (const [param, montarFiltro] of Object.entries(def.filtros || {})) {
				if (q[param] === undefined || q[param] === '') continue;
				const filtro = montarFiltro(String(q[param]));
				if (!filtro) continue;
				where.push(filtro[0]);
				Object.assign(repl, filtro[1] || {});
			}
			if (q.avancado) {
				try {
					const compilado = compilar(q.avancado, def.campos(), { permitido: permitido() });
					if (compilado.sql) {
						where.push(`(${compilado.sql})`);
						Object.assign(repl, compilado.repl);
					}
				} catch (erro) {
					if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
					throw erro;
				}
			}
			const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
			const [{ total }] = await consultar(`SELECT COUNT(*) total ${de(def)} ${whereSql}`, repl);
			if (q.somente_total === '1') return res.json({ total: Number(total) });

			const catalogo = def.colunas();
			const chaves = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas) : [];
			let limite = '';
			const limit = q.limit === undefined ? 100 : parseInt(q.limit, 10);
			if (limit > 0) limite = `LIMIT ${Math.max(parseInt(q.offset, 10) || 0, 0)}, ${limit}`;

			const linhas = await consultar(`
				SELECT ${def.select(ctx())} ${colunasGrid.selectExtra(catalogo, chaves)}
				${de(def)} ${whereSql}
				ORDER BY ${lerOrdem(def, q, catalogo, chaves)} ${limite}`, repl);
			res.json({ total: Number(total), data: linhas.map((l) => saida(def.linha ? def.linha(l) : l)) });
		} catch (erro) {
			falha(res, erro, `Erro ao listar ${def.nome.plural}`);
		}
	}

	async function read(req, res) {
		try {
			await preparar();
			const registro = await detalhar(def, Number(helper.verificarDecodificarPk(req.params.id)) || 0, undefined, req);
			if (!registro) return res.status(404).json({ message: naoEncontrado(def) });
			res.json(saida(registro));
		} catch (erro) {
			falha(res, erro, `Erro ao consultar ${def.nome.singular}`);
		}
	}

	/** GET /<recurso>/:id/resumo — prévia do registro na listagem (definição com resumo()). */
	async function resumo(req, res) {
		try {
			await preparar();
			const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
			const registro = await detalhar(def, codigo, undefined, req);
			if (!registro) return res.status(404).json({ message: naoEncontrado(def) });
			res.json(saida(def.resumo ? await def.resumo(registro, ctx(), req) : registro));
		} catch (erro) {
			falha(res, erro, `Erro ao consultar o resumo de ${def.nome.singular}`);
		}
	}

	// Validação comum (definição + duplicidade sem diferenciar maiúsculas)
	async function validar(req, codigoAtual = 0, atual = null) {
		const body = req.body || {};
		const v = validador(body);
		const resultado = await def.montar(body, { v, ...ctx(), codigoAtual, atual, req });
		for (const regra of def.unico || []) {
			const valores = regra.colunas.map((c) => resultado.dados[c]);
			if (valores.some((x) => x === '' || x === undefined || x === null)) continue;
			const repl = { codigo: codigoAtual };
			const cond = regra.colunas.map((c, i) => {
				repl[`u${i}`] = valores[i];
				return typeof valores[i] === 'string' ? `UPPER(TRIM(${c})) = UPPER(:u${i})` : `${c} = :u${i}`;
			});
			const [repetido] = await consultar(`
				SELECT ${def.pk} codigo FROM ${PED()}.${def.tabela}
				 WHERE ${cond.join(' AND ')} AND ${def.pk} <> :codigo ${def.zeroOculto ? `AND ${def.pk} <> 0` : ''} LIMIT 1`, repl);
			if (repetido) v.problema(`${regra.mensagem} (código ${repetido.codigo})`);
		}
		return { ...resultado, problemas: v.problemas };
	}

	const insercao = (dados) => {
		const colunas = Object.keys(dados);
		return [`(${colunas.map((c) => `\`${c}\``).join(', ')}) VALUES (${colunas.map((c) => `:${c}`).join(', ')})`, dados];
	};
	const ctxTransacao = (t) => ({ ...ctx(), executar: (s, r) => executar(s, r, t), consultar: (s, r) => consultar(s, r, t) });

	async function create(req, res) {
		try {
			await preparar();
			const { dados, listas, problemas } = await validar(req);
			if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
			if (def.datas && def.datas.cadastro) dados[def.datas.cadastro] = hoje();

			let extra = null;
			const codigo = await principal.transaction(async (t) => {
				const [sql, valores] = insercao(dados);
				const [id] = await principal.query(`INSERT INTO ${PED()}.${def.tabela} ${sql}`, { replacements: valores, type: QueryTypes.INSERT, transaction: t });
				if (def.gravarListas) await def.gravarListas(id, listas, ctxTransacao(t), { novo: true });
				if (def.depoisDeGravar) extra = await def.depoisDeGravar(id, ctxTransacao(t), { novo: true, dados, listas, req, transaction: t });
				return id;
			});
			const registro = await detalhar(def, codigo);
			if (extra) Object.assign(registro, extra);
			await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: def.paraLog(registro), descricao: def.descricao(registro) });
			res.json(saida(registro));
		} catch (erro) {
			falha(res, erro, `Erro ao cadastrar ${def.nome.singular}. Nada foi gravado`);
		}
	}

	async function update(req, res) {
		try {
			await preparar();
			const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
			const atual = await detalhar(def, codigo, undefined, req);
			if (!atual) return res.status(404).json({ message: naoEncontrado(def) });

			const { dados, listas, problemas } = await validar(req, codigo, atual);
			if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });
			if (def.datas && def.datas.alteracao) dados[def.datas.alteracao] = hoje();

			const antes = def.paraLog(atual);
			let extra = null;
			await principal.transaction(async (t) => {
				const sets = Object.keys(dados).map((c) => `\`${c}\` = :${c}`).join(', ');
				await executar(`UPDATE ${PED()}.${def.tabela} SET ${sets} WHERE ${def.pk} = :codigo_registro`, { ...dados, codigo_registro: codigo }, t);
				if (def.gravarListas) await def.gravarListas(codigo, listas, ctxTransacao(t), { novo: false, atual });
				if (def.depoisDeGravar) extra = await def.depoisDeGravar(codigo, ctxTransacao(t), { novo: false, atual, dados, listas, req, transaction: t });
			});
			const registro = await detalhar(def, codigo);
			if (extra) Object.assign(registro, extra);
			await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: def.paraLog(registro), descricao: def.descricao(registro) });
			res.json(saida(registro));
		} catch (erro) {
			falha(res, erro, `Erro ao alterar ${def.nome.singular}. Nada foi gravado`);
		}
	}

	// Quantidade de cada uso; tabela ou coluna que a base não tem é ignorada (nem todo cliente tem todos os módulos)
	async function usosDe(codigo) {
		const encontrados = [];
		for (const uso of def.usos(ctx())) {
			try {
				const [linha] = await consultar(uso.sql, { codigo });
				const qtd = Number(linha && linha.qtd) || 0;
				if (qtd > 0) encontrados.push(`${qtd.toLocaleString('pt-BR')} ${uso.nome}`);
			} catch (erro) {
				if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'].includes(codigoDoErro(erro))) throw erro;
			}
		}
		return encontrados;
	}

	/** DELETE /<recurso>/:id[,id...] — tudo ou nada: com um selecionado em uso, nenhum é excluído (409 com os usos). */
	async function remover(req, res) {
		try {
			await preparar();
			const codigos = [...new Set(String(req.params.id).split(',').map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter(Boolean))];
			const registros = [];
			for (const codigo of codigos) {
				const r = await detalhar(def, codigo, undefined, req);
				if (r) registros.push(r);
			}
			if (!registros.length) return res.status(404).json({ message: naoEncontrado(def) });

			const bloqueados = [];
			for (const r of registros) {
				const usos = await usosDe(Number(r.codigo));
				if (usos.length) bloqueados.push(`${def.descricao(r)} (código ${r.codigo}): ${usos.join(', ')}`);
			}
			if (bloqueados.length) {
				return res.status(409).json({
					message: `${nenhum(def)} ${def.nome.singular} foi ${excluido(def)}: ${def.nome.singular} em uso não pode ser ${excluido(def)}; ${def.semUso}. ${bloqueados.join('; ')}`,
					bloqueados,
				});
			}

			const lista = registros.map((r) => Number(r.codigo));
			await principal.transaction(async (t) => {
				if (def.excluirFilhos) await def.excluirFilhos(lista, ctxTransacao(t));
				await executar(`DELETE FROM ${PED()}.${def.tabela} WHERE ${def.pk} IN (:lista)`, { lista }, t);
			});
			for (const r of registros) {
				await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: def.paraLog(r), descricao: def.descricao(r) });
			}
			const n = registros.length;
			res.json({ message: `${n} ${n === 1 ? def.nome.singular : def.nome.plural} ${n === 1 ? excluido(def) : `${excluido(def)}s`}.` });
		} catch (erro) {
			falha(res, erro, `Erro ao excluir ${def.nome.plural}. Nada foi excluído`);
		}
	}

	return { filtros, opcoes, index, read, resumo, create, update, delete: remover };
}

const DEFINICOES = {
	cursos: require('./cursos'),
	pacotes: require('./pacotes'),
	sub_pacotes: require('./sub_pacotes'),
	disciplinas: require('./disciplinas'),
	salas: require('./salas'),
	turmas: require('./turmas'),
	pautas: require('./pautas'),
	reposicoes: require('./reposicoes'),
	presencas: require('./presencas'),
	avaliacoes: require('./avaliacoes'),
	transferencias: require('./transferencias'),
	extra_classes: require('./extra_classes'),
	extra_matriculas: require('./extra_matriculas'),
};

const controladores = {};
function controlador(chave) {
	if (!controladores[chave]) controladores[chave] = criarControlador(DEFINICOES[chave]);
	return controladores[chave];
}

// Telas de filtros salvos (controllers/geral/filtro_salvo.js) e de colunas da grid (controllers/geral/grid_preferencia.js)
const comTela = () => Object.values(DEFINICOES).filter((d) => d.tela);
function telasFiltroSalvo() {
	return Object.fromEntries(comTela().map((d) => [d.tela, () => ({ nome: primeira(d.nome.plural), campos: d.campos(), permitido: async () => () => true })]));
}
function telasGrid() {
	return Object.fromEntries(comTela().map((d) => [d.tela, () => ({ colunas: d.colunas(), permitido: async () => () => true })]));
}

module.exports = { controlador, telasFiltroSalvo, telasGrid, DEFINICOES, validador, SEM_BANCO };
