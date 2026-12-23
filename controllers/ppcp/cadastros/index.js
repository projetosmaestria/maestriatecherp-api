const { QueryTypes } = require('sequelize');
const producao = require('../../../databases/sq_producao');
const helper = require('../../../utils/helper.util');
const auditoria = require('../../../utils/auditoria');
const { compilar, catalogoPublico, ErroFiltro } = require('../../../utils/filtro_avancado');
const colunasGrid = require('../../../utils/colunas_grid');
const { emUso } = require('../../../utils/usos');

/*
 * Cadastros auxiliares do PPCP (módulo PPCP > Cadastros): células de trabalho, máquinas, recursos, ferramentas,
 * conjuntos, motivos de perda, operadores e horários de trabalho. Um só motor (listagem com busca, filtros rápidos, filtro avançado,
 * colunas escolhidas, detalhe, inclusão, alteração e exclusão com auditoria e bloqueio por uso) e uma definição por
 * cadastro em ./<cadastro>.js, com o SQL, as regras de gravação portadas do desktop e os catálogos da tela.
 *
 * Definição: {
 *   chave, tela (filtros salvos e colunas), item (permissão), tabela, alias, nome: { singular, plural, artigo: 'o'|'a' },
 *   select(), joins(), busca: { textos: [...], codigos: [...], condicoes?() => [sql com :texto] }, filtros: { param: (valor) => [sql, repl] | null },
 *   ordenacoes: { campo: expressão }, ordemPadrao, campos(), colunas(), atalhos, opcoes(),
 *   montar(body, ctx) => { dados: { COLUNA: valor }, listas?, problemas }, unico?: { coluna, campo, mensagem },
 *   detalhar?(registro), gravarListas?(codigo, listas, transacao), excluirFilhos?(codigos, transacao),
 *   usos(), semUso (o que fazer quando está em uso), rotulos, paraLog(registro), descricao(registro)
 * }
 * Tudo que monta SQL com o banco da empresa é função (o prefixo depende da requisição).
 */

const { PRODUCAO, PUBLICO, preparar, tem } = require('./util');

const consultar = (sql, replacements = {}, transaction) => producao.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction) => producao.query(sql, { replacements, transaction });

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
		decimal(campo, rotulo, { min = 0, max = 999999999, casas = 4 } = {}) {
			const n = numero(campo);
			if (n === null) return 0;
			if (Number.isNaN(n) || n < min || n > max) {
				problemas.push(`${primeira(rotulo)} deve ser um número de ${min.toLocaleString('pt-BR')} a ${max.toLocaleString('pt-BR', { maximumFractionDigits: casas })}`);
				return 0;
			}
			return Number(n.toFixed(casas));
		},
		sn: (campo, padrao = 'N') => (['S', 'N'].includes(bruto(campo)) ? bruto(campo) : padrao),
		opcao(campo, rotulo, opcoes, { obrigatorio = true, padrao = '' } = {}) {
			const v = bruto(campo);
			const achada = Object.keys(opcoes).find((o) => o.toUpperCase() === v.toUpperCase());
			if (achada) return achada;
			// Sem valor: usa o padrão (quando há); valor fora da lista é sempre recusado
			if (!v && padrao) return padrao;
			if (v || obrigatorio) problemas.push(`Escolha ${rotulo}`);
			return padrao;
		},
		data(campo, rotulo) {
			const v = bruto(campo);
			if (!v) return null;
			if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) {
				problemas.push(`${primeira(rotulo)} inválida`);
				return null;
			}
			return v;
		},
		/** Código de outro cadastro (0 = sem vínculo, como grava o desktop); confere se existe. */
		async vinculo(campo, rotulo, sqlExiste, { obrigatorio = false } = {}) {
			const n = parseInt(helper.verificarDecodificarPk(bruto(campo)), 10) || 0;
			if (!n) {
				if (obrigatorio) problemas.push(`Informe ${rotulo}`);
				return 0;
			}
			const [linha] = await consultar(sqlExiste, { codigo: n });
			if (!linha) problemas.push(`${primeira(rotulo)}: código ${n} não encontrado`);
			return n;
		},
		lista: (campo) => (Array.isArray(body[campo]) ? body[campo] : []),
	};
}

const primeira = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const plural = (def) => def.nome.plural;
const nenhum = (def) => (def.nome.artigo === 'a' ? 'Nenhuma' : 'Nenhum');
const excluido = (def) => (def.nome.artigo === 'a' ? 'excluída' : 'excluído');

/* ---------- consultas ---------- */

const de = (def) => `FROM ${PRODUCAO}.${def.tabela} ${def.alias} ${def.joins ? def.joins() : ''}`;

function saida(registro) {
	if (registro && registro.codigo !== undefined) registro.codigo = helper.verificarCodificarPk(registro.codigo);
	return registro;
}

async function detalhar(def, codigo, transaction) {
	const [registro] = await consultar(`SELECT ${def.select()} ${de(def)} WHERE ${def.alias}.CODIGO = :codigo`, { codigo }, transaction);
	if (!registro) return null;
	if (def.detalhar) await def.detalhar(registro, { consultar, PRODUCAO, PUBLICO });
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
	return `${expressao} ${direcao}, ${def.alias}.CODIGO ASC`;
}

function criarControlador(def) {
	const LOG = { tabela: def.tabela, entidade: primeira(def.nome.singular), rotulos: def.rotulos, ignorar: def.ignorarNoLog || [] };
	const permitido = () => () => true;
	// Colunas de scripts que podem faltar no cliente (ex.: ATIVO): conferidas antes de montar o SQL
	const prepararColunas = async () => { for (const [tabela, coluna] of def.colunasOpcionais || []) await preparar(tabela, coluna); };

	/** GET /<recurso>/filtros — catálogo do filtro avançado, com as opções das listas e os filtros prontos. */
	async function filtros(req, res) {
		try {
			await prepararColunas();
			const opcoes = def.opcoesFiltro ? await def.opcoesFiltro({ consultar, PRODUCAO, PUBLICO }) : {};
			const lista = catalogoPublico(def.campos(), permitido())
				.map((c) => (opcoes[c.campo] ? { ...c, opcoes: opcoes[c.campo] } : c))
				.filter((c) => c.tipo !== 'lista' || c.busca || (c.opcoes && c.opcoes.length));
			res.json({ campos: lista, atalhos: def.atalhos || [] });
		} catch (erro) {
			console.error(`Erro ao montar o catálogo de filtros de ${plural(def)}:`, erro);
			res.status(500).json({ message: 'Erro ao carregar os filtros avançados.' });
		}
	}

	/** GET /<recurso>/opcoes — listas que o formulário e os filtros da tela usam (ex.: calendários). */
	async function opcoes(req, res) {
		try {
			await prepararColunas();
			res.json(def.opcoes ? await def.opcoes({ consultar, PRODUCAO, PUBLICO }) : {});
		} catch (erro) {
			console.error(`Erro ao carregar as opções de ${plural(def)}:`, erro);
			res.status(500).json({ message: 'Erro ao carregar as opções da tela.' });
		}
	}

	/** GET /<recurso>/ — listagem: texto, filtros rápidos, avancado, somente_total, colunas, ordem, offset, limit (-1 = todos). */
	async function index(req, res) {
		try {
			await prepararColunas();
			const q = req.query;
			const where = [];
			const repl = {};

			const texto = String(q.texto || '').trim();
			if (texto) {
				const ou = def.busca.textos.map((c) => `${c} LIKE :texto`);
				if (def.busca.condicoes) ou.push(...def.busca.condicoes());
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
				SELECT ${def.select()} ${colunasGrid.selectExtra(catalogo, chaves)}
				${de(def)} ${whereSql}
				ORDER BY ${lerOrdem(def, q, catalogo, chaves)} ${limite}`, repl);
			res.json({ total: Number(total), data: linhas.map(saida) });
		} catch (erro) {
			console.error(`Erro ao listar ${plural(def)}:`, erro);
			res.status(500).json({ message: `Erro ao listar ${plural(def)}.` });
		}
	}

	async function read(req, res) {
		try {
			await prepararColunas();
			const registro = await detalhar(def, Number(helper.verificarDecodificarPk(req.params.id)) || 0);
			if (!registro) return res.status(404).json({ message: `${primeira(def.nome.singular)} não encontrad${def.nome.artigo}.` });
			res.json(saida(registro));
		} catch (erro) {
			console.error(`Erro ao consultar ${def.nome.singular}:`, erro);
			res.status(500).json({ message: `Erro ao consultar ${def.nome.singular}.` });
		}
	}

	// Validação comum (definição + duplicidade sem diferenciar maiúsculas)
	async function validar(body, codigoAtual = 0) {
		const v = validador(body);
		const resultado = await def.montar(body, { v, consultar, PRODUCAO, PUBLICO, codigoAtual });
		// Situação (coluna ATIVO do script_ppcp_cadastros_ativo_indices.sql, quando já existe no cliente)
		if ((def.colunasOpcionais || []).some(([t, c]) => t === def.tabela && c === 'ATIVO') && tem(def.tabela)) {
			resultado.dados.ATIVO = body.ativo === 'N' ? 'N' : 'S';
		}
		if (def.unico) {
			const valor = resultado.dados[def.unico.coluna];
			if (valor) {
				const [repetido] = await consultar(`
					SELECT CODIGO codigo FROM ${PRODUCAO}.${def.tabela}
					 WHERE UPPER(TRIM(${def.unico.coluna})) = UPPER(:valor) AND CODIGO <> :codigo LIMIT 1`, { valor, codigo: codigoAtual });
				if (repetido) v.problema(`${def.unico.mensagem} (código ${repetido.codigo})`);
			}
		}
		return { ...resultado, problemas: v.problemas };
	}

	const insercao = (dados) => {
		const colunas = Object.keys(dados);
		return [`(${colunas.map((c) => `\`${c}\``).join(', ')}) VALUES (${colunas.map((c) => `:${c}`).join(', ')})`, dados];
	};

	async function create(req, res) {
		try {
			await prepararColunas();
			const { dados, listas, problemas } = await validar(req.body || {});
			if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

			const codigo = await producao.transaction(async (t) => {
				const [sql, valores] = insercao(dados);
				const [id] = await producao.query(`INSERT INTO ${PRODUCAO}.${def.tabela} ${sql}`, { replacements: valores, type: QueryTypes.INSERT, transaction: t });
				if (def.gravarListas) await def.gravarListas(id, listas, { executar: (s, r) => executar(s, r, t), consultar: (s, r) => consultar(s, r, t), PRODUCAO, PUBLICO });
				return id;
			});
			const registro = await detalhar(def, codigo);
			await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: def.paraLog(registro), descricao: def.descricao(registro) });
			res.json(saida(registro));
		} catch (erro) {
			console.error(`Erro ao cadastrar ${def.nome.singular}:`, erro);
			res.status(500).json({ message: `Erro ao cadastrar ${def.nome.singular}. Nada foi gravado.` });
		}
	}

	async function update(req, res) {
		try {
			await prepararColunas();
			const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
			const atual = await detalhar(def, codigo);
			if (!atual) return res.status(404).json({ message: `${primeira(def.nome.singular)} ${req.params.id} não encontrad${def.nome.artigo}.` });

			const { dados, listas, problemas } = await validar(req.body || {}, codigo);
			if (problemas.length) return res.status(422).json({ message: problemas.join('; '), erros: problemas });

			const antes = def.paraLog(atual);
			await producao.transaction(async (t) => {
				const sets = Object.keys(dados).map((c) => `\`${c}\` = :${c}`).join(', ');
				await executar(`UPDATE ${PRODUCAO}.${def.tabela} SET ${sets} WHERE CODIGO = :codigo_registro`, { ...dados, codigo_registro: codigo }, t);
				if (def.gravarListas) await def.gravarListas(codigo, listas, { executar: (s, r) => executar(s, r, t), consultar: (s, r) => consultar(s, r, t), PRODUCAO, PUBLICO });
			});
			const registro = await detalhar(def, codigo);
			await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois: def.paraLog(registro), descricao: def.descricao(registro) });
			res.json(saida(registro));
		} catch (erro) {
			console.error(`Erro ao alterar ${def.nome.singular}:`, erro);
			res.status(500).json({ message: `Erro ao alterar ${def.nome.singular}. Nada foi gravado.` });
		}
	}

	/** DELETE /<recurso>/:id[,id...] — tudo ou nada: com um selecionado em uso, nenhum é excluído (409 com os usos). */
	async function remover(req, res) {
		try {
			await prepararColunas();
			const codigos = [...new Set(String(req.params.id).split(',').map((c) => Number(helper.verificarDecodificarPk(c)) || 0).filter(Boolean))];
			if (!codigos.length) return res.status(404).json({ message: `${primeira(def.nome.singular)} não encontrad${def.nome.artigo}.` });
			const registros = [];
			for (const codigo of codigos) {
				const r = await detalhar(def, codigo);
				if (r) registros.push(r);
			}
			if (!registros.length) return res.status(404).json({ message: `${primeira(def.nome.plural)} ${req.params.id} não encontrad${def.nome.artigo}s.` });

			const bloqueados = [];
			for (const r of registros) {
				const usos = await emUso(await def.usos(), { codigo: Number(r.codigo) });
				if (usos.length) bloqueados.push(`${def.descricao(r)} (código ${r.codigo}): ${usos.join(', ')}`);
			}
			if (bloqueados.length) {
				return res.status(409).json({
					message: `${nenhum(def)} ${def.nome.singular} foi ${excluido(def)}: ${def.nome.singular} em uso não pode ser ${excluido(def)}; ${def.semUso}. ${bloqueados.join('; ')}`,
					bloqueados,
				});
			}

			const lista = registros.map((r) => Number(r.codigo));
			await producao.transaction(async (t) => {
				if (def.excluirFilhos) await def.excluirFilhos(lista, { executar: (s, r) => executar(s, r, t), PRODUCAO });
				await executar(`DELETE FROM ${PRODUCAO}.${def.tabela} WHERE CODIGO IN (:lista)`, { lista }, t);
			});
			for (const r of registros) {
				await auditoria.registrar(req, { ...LOG, registroId: r.codigo, acao: 'E', antes: def.paraLog(r), descricao: def.descricao(r) });
			}
			res.json({ message: `${registros.length} ${registros.length === 1 ? def.nome.singular : def.nome.plural} ${registros.length === 1 ? excluido(def) : `${excluido(def)}s`}.` });
		} catch (erro) {
			console.error(`Erro ao excluir ${plural(def)}:`, erro);
			res.status(500).json({ message: `Erro ao excluir ${plural(def)}. Nada foi excluído.` });
		}
	}

	return { filtros, opcoes, index, read, create, update, delete: remover };
}

const DEFINICOES = {
	celulas: require('./celulas'),
	maquinas: require('./maquinas'),
	recursos: require('./recursos'),
	ferramentas: require('./ferramentas'),
	conjuntos: require('./conjuntos'),
	motivos_perda: require('./motivos_perda'),
	operadores: require('./operadores'),
	horarios: require('./horarios'),
};

const controladores = {};
function controlador(chave) {
	if (!controladores[chave]) controladores[chave] = criarControlador(DEFINICOES[chave]);
	return controladores[chave];
}

// Telas de filtros salvos (controllers/geral/filtro_salvo.js) e de colunas da grid (controllers/geral/grid_preferencia.js)
function telasFiltroSalvo() {
	return Object.fromEntries(Object.values(DEFINICOES).map((d) => [d.tela, () => ({ nome: primeira(d.nome.plural), campos: d.campos(), permitido: async () => () => true })]));
}
function telasGrid() {
	return Object.fromEntries(Object.values(DEFINICOES).map((d) => [d.tela, () => ({ colunas: d.colunas(), permitido: async () => () => true })]));
}

module.exports = { controlador, telasFiltroSalvo, telasGrid, DEFINICOES };
