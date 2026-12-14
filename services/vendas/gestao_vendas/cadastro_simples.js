const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const t = require('./tabelas');

/*
 * Cadastros simples da Gestão de Vendas com a mesma forma (código, descrição, ativo e data de cadastro): Catálogos
 * (principal.catalogos, TFRM_ConsultaCatalogo/TFRM_CadastroCatalogo) e Frotas (principal.frotas,
 * TFRM_ConsultaFrotas/TFRM_CadastroFrotas).
 *
 * Diferenças do desktop (erros corrigidos):
 * - o código é o auto-incremento do banco (o desktop lia o próximo número antes de gravar, com risco de repetir);
 * - a descrição é gravada como o usuário digitou (sem forçar maiúsculas), conferida sem os espaços extras, e não
 *   pode repetir outra do mesmo cadastro (a comparação não diferencia maiúsculas de minúsculas);
 * - a exclusão confere o uso antes (o desktop apagava o catálogo usado em lotes e, na frota com clientes, o banco
 *   recusava sem aviso);
 * - a pesquisa não acumula condições (no desktop cada tecla somava um filtro) e a lista vem em ordem.
 */

const p2 = (n) => String(n).padStart(2, '0');
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
const DATA = (col) => `IF(${col} IS NULL OR ${col} = '0000-00-00', '', DATE_FORMAT(${col}, '%Y-%m-%d'))`;

/**
 * cfg: { tabela, chave (coluna do código), rotulo ('Catálogo'), artigo ('o'), detalhe(id, tr), usos(id, tr) → [motivos] }.
 */
function criarCadastroSimples(cfg) {
	const tab = () => `${b.PRI()}.${cfg.tabela}`;
	const paraTela = (l) => ({ id: Number(l.id), descricao: l.descricao || '', ativo: l.ativo !== 'N', data_cadastro: l.data_cadastro || '' });
	const ORDENS = { codigo: 'x.CODIGO_ORDEM', descricao: 'descricao', cadastro: 'x.DATA_CADASTRO' };

	async function listar(q = {}) {
		const partes = [`x.${cfg.chave} <> 0`];
		const params = {};
		const texto = String(q.texto || '').trim();
		if (texto) {
			params.texto = `%${texto}%`;
			partes.push(/^\d+$/.test(texto) ? `(x.DESCRICAO LIKE :texto OR x.${cfg.chave} = :numero)` : 'x.DESCRICAO LIKE :texto');
			if (/^\d+$/.test(texto)) params.numero = Number(texto);
		}
		if (['S', 'N'].includes(String(q.ativo || '').toUpperCase())) { partes.push('x.ATIVO = :ativo'); params.ativo = String(q.ativo).toUpperCase(); }
		let ordem = 'descricao';
		let direcao = 'ASC';
		try {
			const o = typeof q.ordem === 'string' && q.ordem.startsWith('[') ? JSON.parse(q.ordem)[0] : null;
			if (o && ORDENS[o.campo]) { ordem = o.campo; direcao = o.ordem === 'desc' ? 'DESC' : 'ASC'; }
		} catch (e) { /* ordem padrão: descrição */ }
		const where = partes.join(' AND ');
		const limite = Number(q.limit) === -1 ? `LIMIT ${t.LIMITES.exportacao}` : `LIMIT ${Math.min(Math.max(parseInt(q.limit, 10) || 50, 1), 500)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`;
		const colOrdem = ORDENS[ordem].replace('x.CODIGO_ORDEM', `x.${cfg.chave}`);
		const [[c], linhas] = await Promise.all([
			b.consultar(`SELECT COUNT(*) total FROM ${tab()} x WHERE ${where}`, params),
			b.consultar(`SELECT x.${cfg.chave} id, TRIM(x.DESCRICAO) descricao, x.ATIVO ativo, ${DATA('x.DATA_CADASTRO')} data_cadastro FROM ${tab()} x
				WHERE ${where} ORDER BY ${colOrdem} ${direcao}, x.${cfg.chave} ${direcao} ${limite}`, params),
		]);
		return { total: Number(c.total) || 0, data: linhas.map(paraTela) };
	}

	async function ler(id, tr = null, { travar = false } = {}) {
		const [l] = await b.consultar(`SELECT x.${cfg.chave} id, TRIM(x.DESCRICAO) descricao, x.ATIVO ativo, ${DATA('x.DATA_CADASTRO')} data_cadastro FROM ${tab()} x
			WHERE x.${cfg.chave} = :id AND x.${cfg.chave} <> 0${travar ? ' FOR UPDATE' : ''}`, { id: Number(id) || 0 }, tr);
		if (!l) throw new ErroBaixa(404, `${cfg.rotulo} não encontrad${cfg.artigo}.`);
		return paraTela(l);
	}

	async function detalhe(id) {
		const r = await ler(id);
		return { ...r, ...(cfg.detalhe ? await cfg.detalhe(r.id) : {}) };
	}

	/** Confere o corpo: descrição (obrigatória, até 100, como digitada, sem repetir) e ativo. */
	function validar(body = {}) {
		const descricao = String(body.descricao ?? '').trim().replace(/\s+/g, ' ');
		const problemas = [];
		if (!descricao) problemas.push('Informe a descrição.');
		if (descricao.length > t.LIMITES.descricao) problemas.push(`A descrição tem até ${t.LIMITES.descricao} caracteres.`);
		const ativo = body.ativo === false || String(body.ativo).toUpperCase() === 'N' ? 'N' : 'S';
		return { descricao, ativo, problemas };
	}

	async function salvar(id, body, ctx = {}) {
		const d = validar(body);
		if (d.problemas.length) throw new ErroBaixa(422, d.problemas.join(' '));
		return b.emTransacao(ctx.tr || null, async (tr) => {
			const antes = id ? await ler(id, tr, { travar: true }) : null;
			const [rep] = await b.consultar(`SELECT ${cfg.chave} id FROM ${tab()} WHERE UPPER(TRIM(DESCRICAO)) = UPPER(:d) AND ${cfg.chave} <> :id LIMIT 1`, { d: d.descricao, id: antes ? antes.id : 0 }, tr);
			if (rep) throw new ErroBaixa(409, `Já existe ${cfg.artigo === 'a' ? 'uma' : 'um'} ${cfg.rotulo.toLowerCase()} com esta descrição (código ${rep.id}).`);
			let codigo = antes ? antes.id : 0;
			if (antes) await b.executar(`UPDATE ${tab()} SET DESCRICAO = :descricao, ATIVO = :ativo WHERE ${cfg.chave} = :id`, { ...d, id: codigo }, tr);
			else codigo = await b.inserir(`INSERT INTO ${tab()} (DESCRICAO, ATIVO, DATA_CADASTRO) VALUES (:descricao, :ativo, :hoje)`, { ...d, hoje: hoje() }, tr);
			return { antes, depois: await ler(codigo, tr) };
		});
	}

	async function excluir(id, ctx = {}) {
		return b.emTransacao(ctx.tr || null, async (tr) => {
			const antes = await ler(id, tr, { travar: true });
			const usos = cfg.usos ? await cfg.usos(antes.id, tr) : [];
			if (usos.length) throw new ErroBaixa(409, `${cfg.rotulo} ${antes.id} não pode ser excluíd${cfg.artigo}: ${usos.join('; ')}. Inative em vez de excluir.`);
			await b.executar(`DELETE FROM ${tab()} WHERE ${cfg.chave} = :id`, { id: antes.id }, tr);
			return { antes };
		});
	}

	return { listar, ler, detalhe, validar, salvar, excluir };
}

const contar = async (sql, id, tr) => Number((await b.consultar(sql, { id }, tr))[0].n) || 0;
const plural = (n, um, varios) => `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;

/** Catálogos (principal.catalogos). */
const catalogos = criarCadastroSimples({
	tabela: 'catalogos', chave: 'ID', rotulo: 'Catálogo', artigo: 'o',
	detalhe: async (id) => {
		const [r] = await b.consultar(`SELECT (SELECT COUNT(*) FROM ${b.PRI()}.catalogos_lote WHERE LIG_ID_CATALOGO = :id) lotes,
			(SELECT COUNT(*) FROM ${b.PRI()}.catalogos_lista_clientes lc JOIN ${b.PRI()}.catalogos_lote l ON l.ID_LOTE = lc.LIG_ID_LOTE WHERE l.LIG_ID_CATALOGO = :id) clientes,
			(SELECT COUNT(*) FROM ${b.PRI()}.catalogos_lista_clientes WHERE LIG_ID_CATALOGO_INDIV = :id) individuais,
			(SELECT ${DATA('MAX(DATA_ENVIO)')} FROM ${b.PRI()}.catalogos_lote WHERE LIG_ID_CATALOGO = :id) ultimo_envio`, { id });
		return { lotes: Number(r.lotes) || 0, clientes_lotes: Number(r.clientes) || 0, envios_individuais: Number(r.individuais) || 0, ultimo_envio: r.ultimo_envio || '' };
	},
	usos: async (id, tr) => {
		const lotes = await contar(`SELECT COUNT(*) n FROM ${b.PRI()}.catalogos_lote WHERE LIG_ID_CATALOGO = :id`, id, tr);
		const indiv = await contar(`SELECT COUNT(*) n FROM ${b.PRI()}.catalogos_lista_clientes WHERE LIG_ID_CATALOGO_INDIV = :id`, id, tr);
		return [lotes && `está em ${plural(lotes, 'lote', 'lotes')}`, indiv && `tem ${plural(indiv, 'envio individual', 'envios individuais')}`].filter(Boolean);
	},
});

/** Frotas (principal.frotas), com os clientes que têm a frota (frotas_clientes). */
const frotas = criarCadastroSimples({
	tabela: 'frotas', chave: 'ID_FROTA', rotulo: 'Frota', artigo: 'a',
	detalhe: async (id) => {
		const clientes = await b.consultar(`SELECT fc.LIG_ID_CLIENTE cliente, TRIM(c.NOME) nome, fc.QUANTIDADE quantidade, ${DATA('fc.DATA_CADASTRO')} desde
			FROM ${b.PRI()}.frotas_clientes fc LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = fc.LIG_ID_CLIENTE WHERE fc.LIG_ID_FROTA = :id ORDER BY c.NOME LIMIT 1000`, { id });
		const [tot] = await b.consultar(`SELECT COUNT(*) n, COALESCE(SUM(QUANTIDADE), 0) q FROM ${b.PRI()}.frotas_clientes WHERE LIG_ID_FROTA = :id`, { id });
		return {
			clientes: clientes.map((c) => ({ cliente: Number(c.cliente), nome: c.nome || '', quantidade: Number(c.quantidade) || 0, desde: c.desde || '' })),
			total_clientes: Number(tot.n) || 0, total_veiculos: Number(tot.q) || 0,
		};
	},
	usos: async (id, tr) => {
		const n = await contar(`SELECT COUNT(*) n FROM ${b.PRI()}.frotas_clientes WHERE LIG_ID_FROTA = :id`, id, tr);
		return n ? [`está ligada a ${plural(n, 'cliente', 'clientes')}`] : [];
	},
});

module.exports = { criarCadastroSimples, catalogos, frotas, hoje };
