const crypto = require('crypto');
const c = require('./catalogo');

/*
 * Regras puras dos Parâmetros da API (sem banco): token, situações de pedido, leitura do pedido da tela e montagem
 * das colunas. Os nomes dos campos da tela ficam aqui; os da tabela, em paraColunas/deColunas.
 */

const ALFABETO = '1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const parte = () => Array.from({ length: 25 }, () => ALFABETO[crypto.randomInt(ALFABETO.length)]).join('');

/** Token novo como o do desktop (TParametroAPISAX.novoToken): 25 letras/números + "." + 25, com sorteio seguro. */
const novoToken = () => `${parte()}.${parte()}`;

const TOKEN_VALIDO = /^[A-Za-z0-9]{25}\.[A-Za-z0-9]{25}$/;

/** Começo e fim do token, para listas e logs. */
const mascararToken = (t) => {
	const s = String(t || '');
	return s.length > 12 ? `${s.slice(0, 6)}…${s.slice(-4)}` : (s ? '…' : '');
};

const CODIGOS_SITUACAO = c.SITUACOES.map((s) => s.codigo);

/** '"EA","AI"' → ['EA', 'AI'] (só códigos conhecidos, na ordem do desktop). */
const lerSituacoes = (texto) => {
	const achados = new Set(String(texto || '').toUpperCase().match(/[A-Z]{2}/g) || []);
	return CODIGOS_SITUACAO.filter((s) => achados.has(s));
};

/** ['AI', 'EA'] → '"EA","AI"' (vazio quando nenhuma, como o desktop). */
const formatarSituacoes = (lista) => {
	const marcadas = new Set(lista);
	return CODIGOS_SITUACAO.filter((s) => marcadas.has(s)).map((s) => `"${s}"`).join(',');
};

const sn = (v) => (v === true || v === 'S' || v === 's' || v === 1 || v === '1' || v === 'true' ? 'S' : 'N');
const ehS = (v) => sn(v) === 'S';
const texto = (v) => String(v ?? '').trim();
const inteiro = (v) => {
	const n = Number(v);
	return Number.isInteger(n) && n > 0 ? n : 0;
};
const umDe = (valor, lista, padrao) => (lista.some((i) => i.codigo === valor) ? valor : padrao);

/** Códigos inteiros positivos, sem repetir; os inválidos vão para "invalidos". */
function codigos(lista) {
	const validos = [];
	const invalidos = [];
	for (const v of Array.isArray(lista) ? lista : []) {
		const n = inteiro(typeof v === 'object' && v ? v.codigo : v);
		if (!n) invalidos.push(v);
		else if (!validos.includes(n)) validos.push(n);
	}
	return { validos, invalidos };
}

/** Permissões da tela ({ PRODUTO: { GET: true } }) para todas as 136 colunas, S/N. */
function permissoes(pedido) {
	const p = pedido && typeof pedido === 'object' ? pedido : {};
	return Object.fromEntries(c.PREFIXOS.map((pref) => [pref, Object.fromEntries(c.METODOS.map((m) => [m, ehS((p[pref] || {})[m])]))]));
}

/** Uma linha do faturamento de pedido de compra; problemas com o número da linha. */
function linhaFaturamento(l, i, problemas) {
	const n = i + 1;
	const f = {
		empresa: inteiro(l.empresa), transacao: inteiro(l.transacao), serie: inteiro(l.serie), plano: inteiro(l.plano), setor: inteiro(l.setor),
		faturar_venda: ehS(l.faturar_venda),
	};
	const faltam = [['empresa', 'empresa'], ['transacao', 'transação de compra'], ['serie', 'série de compra'], ['plano', 'plano financeiro de compra'], ['setor', 'setor de compra']]
		.filter(([k]) => !f[k]).map(([, r]) => r);
	if (f.faturar_venda) {
		Object.assign(f, { transacao_venda: inteiro(l.transacao_venda), serie_venda: inteiro(l.serie_venda), plano_venda: inteiro(l.plano_venda), setor_venda: inteiro(l.setor_venda) });
		faltam.push(...[['transacao_venda', 'transação de venda'], ['serie_venda', 'série de venda'], ['plano_venda', 'plano financeiro de venda'], ['setor_venda', 'setor de venda']]
			.filter(([k]) => !f[k]).map(([, r]) => r));
	} else {
		Object.assign(f, { transacao_venda: null, serie_venda: null, plano_venda: null, setor_venda: null });
	}
	if (faltam.length) problemas.push(`Faturamento de pedido de compra, linha ${n}: informe ${faltam.join(', ')}.`);
	return f;
}

/**
 * Pedido da tela → { dados, problemas }. A senha só muda quando vem preenchida (ou com limpar_senha);
 * o token vazio num parâmetro novo é gerado aqui.
 */
function normalizar(pedido, { novo }) {
	const p = pedido && typeof pedido === 'object' ? pedido : {};
	const problemas = [];
	const L = c.LIMITES;

	const descricao = texto(p.descricao).toUpperCase();
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > L.descricao) problemas.push(`A descrição tem no máximo ${L.descricao} caracteres.`);

	let token = texto(p.token);
	if (!token && novo) token = novoToken();
	if (!TOKEN_VALIDO.test(token)) problemas.push('O token deve ter 51 caracteres: 25 letras ou números, um ponto e mais 25 letras ou números. Use Gerar novo token.');

	const usuario = texto(p.usuario);
	if (usuario.length > L.usuario) problemas.push(`O usuário do Basic Auth tem no máximo ${L.usuario} caracteres.`);
	let senha;
	if (ehS(p.limpar_senha)) senha = null;
	else if (texto(p.senha)) senha = texto(p.senha);
	if (senha && senha.length > L.senha) problemas.push(`A senha do Basic Auth tem no máximo ${L.senha} caracteres.`);

	const permitir = p.permitir || {};
	const listas = {};
	for (const [nome, def] of Object.entries(c.LISTAS)) {
		const { validos, invalidos } = codigos((p.listas || {})[nome]);
		if (invalidos.length) problemas.push(`${def.rotulo}: há códigos inválidos na lista.`);
		if (validos.length > L.itens) problemas.push(`${def.rotulo}: no máximo ${L.itens} itens.`);
		listas[nome] = validos;
	}

	const faturamento = (Array.isArray(p.faturamento) ? p.faturamento : []).map((l, i) => linhaFaturamento(l || {}, i, problemas));
	const vistas = new Set();
	for (const f of faturamento) {
		if (f.empresa && vistas.has(f.empresa)) problemas.push(`Faturamento de pedido de compra: a empresa ${f.empresa} aparece mais de uma vez.`);
		vistas.add(f.empresa);
	}

	const dados = {
		descricao, token, usuario: usuario || null, senha,
		ativo: sn(p.ativo ?? 'S'),
		fila_ativa: sn(p.fila_ativa),
		pedido_fila: umDe(p.pedido_fila, c.PEDIDO_FILA, 'TODOS'),
		produto_fila: umDe(p.produto_fila, c.PRODUTO_FILA, 'DESTACADO'),
		atualizar_cliente: sn(p.atualizar_cliente ?? 'S'),
		identificacao: umDe(p.identificacao, c.IDENTIFICACOES, 'CODIGO'),
		situacoes_compra: lerSituacoes(Array.isArray(p.situacoes_compra) ? p.situacoes_compra.join(',') : p.situacoes_compra),
		situacoes_venda: lerSituacoes(Array.isArray(p.situacoes_venda) ? p.situacoes_venda.join(',') : p.situacoes_venda),
		permitir: {
			empresas: sn(permitir.empresas ?? 'S'), sem_empresas: sn(permitir.sem_empresas ?? 'S'), marcas: sn(permitir.marcas ?? 'S'),
			fornecedores: sn(permitir.fornecedores ?? 'S'), setores: sn(permitir.setores ?? 'S'), centros_custo: sn(permitir.centros_custo ?? 'S'),
		},
		permissoes: permissoes(p.permissoes),
		listas,
		faturamento,
	};
	return { dados, problemas };
}

/** Dados normalizados → colunas de parametro_api_sax (a senha só entra quando muda). */
function paraColunas(d) {
	const colunas = {
		DESCRICAO: d.descricao, TOKEN: d.token, USERNAME: d.usuario, ATIVO: d.ativo, FILA_ATIVA: d.fila_ativa, PEDIDO_FILA: d.pedido_fila,
		PRODUTO_FILA: d.produto_fila, ATUALIZAR_DADOS_CLIENTE_PEDIDO: d.atualizar_cliente, IDENTIFICACAO_PRODUTO: d.identificacao,
		SITUACOES_PEDIDO_COMPRA: formatarSituacoes(d.situacoes_compra), SITUACOES_PEDIDO_VENDA: formatarSituacoes(d.situacoes_venda),
		PERMITIR_TODAS_EMPRESAS: d.permitir.empresas, PERMITIR_SEM_EMPRESAS: d.permitir.sem_empresas, PERMITIR_TODAS_MARCAS: d.permitir.marcas,
		PERMITIR_TODOS_FORNECEDORES: d.permitir.fornecedores, PERMITIR_TODOS_SETORES: d.permitir.setores, PERMITIR_TODOS_CENTROS_CUSTO: d.permitir.centros_custo,
	};
	if (d.senha !== undefined) colunas.PASSWORD = d.senha;
	for (const pref of c.PREFIXOS) for (const m of c.METODOS) colunas[`${pref}_${m}`] = d.permissoes[pref][m] ? 'S' : 'N';
	return colunas;
}

/** Linha de parametro_api_sax → dados da tela (sem a senha). */
function deColunas(r) {
	return {
		id: r.ID, descricao: r.DESCRICAO || '', token: r.TOKEN || '', usuario: r.USERNAME || '', tem_senha: !!r.PASSWORD,
		ativo: sn(r.ATIVO ?? 'S'), fila_ativa: sn(r.FILA_ATIVA), pedido_fila: umDe(r.PEDIDO_FILA, c.PEDIDO_FILA, 'TODOS'),
		produto_fila: umDe(r.PRODUTO_FILA, c.PRODUTO_FILA, 'DESTACADO'), atualizar_cliente: sn(r.ATUALIZAR_DADOS_CLIENTE_PEDIDO ?? 'S'),
		identificacao: umDe(r.IDENTIFICACAO_PRODUTO, c.IDENTIFICACOES, 'CODIGO'),
		situacoes_compra: lerSituacoes(r.SITUACOES_PEDIDO_COMPRA), situacoes_venda: lerSituacoes(r.SITUACOES_PEDIDO_VENDA),
		permitir: {
			empresas: sn(r.PERMITIR_TODAS_EMPRESAS ?? 'S'), sem_empresas: sn(r.PERMITIR_SEM_EMPRESAS ?? 'S'), marcas: sn(r.PERMITIR_TODAS_MARCAS ?? 'S'),
			fornecedores: sn(r.PERMITIR_TODOS_FORNECEDORES ?? 'S'), setores: sn(r.PERMITIR_TODOS_SETORES ?? 'S'), centros_custo: sn(r.PERMITIR_TODOS_CENTROS_CUSTO ?? 'S'),
		},
		permissoes: Object.fromEntries(c.PREFIXOS.map((pref) => [pref, Object.fromEntries(c.METODOS.map((m) => [m, r[`${pref}_${m}`] === 'S']))])),
	};
}

/** Texto do log do desktop (sem o token, que é a credencial). */
const textoLog = (id, descricao) => `PARAMETRO MaestriaTech API ${id}/${descricao || ''}`;

/** Resumo para a auditoria: o que mudou, sem token nem senha em claro. */
function resumo(d) {
	if (!d) return null;
	const metodos = c.PREFIXOS.reduce((n, pref) => n + c.METODOS.filter((m) => d.permissoes[pref][m]).length, 0);
	const lista = (nome) => (d.listas && d.listas[nome] ? d.listas[nome].join(', ') : '');
	return {
		descricao: d.descricao, token: mascararToken(d.token), usuario: d.usuario || '', ativo: d.ativo, fila_ativa: d.fila_ativa,
		pedido_fila: d.pedido_fila, produto_fila: d.produto_fila, atualizar_cliente: d.atualizar_cliente, identificacao: d.identificacao,
		situacoes_compra: d.situacoes_compra.join(', '), situacoes_venda: d.situacoes_venda.join(', '), permissoes: `${metodos} liberadas`,
		permitir: Object.entries(d.permitir).filter(([, v]) => v === 'S').map(([k]) => k).join(', '),
		empresas: lista('empresas'), marcas: lista('marcas'), fornecedores: lista('fornecedores'), setores: lista('setores'),
		centros_custo: lista('centros_custo'), setores_fila: lista('setores_fila'), tabelas_preco: lista('tabelas_preco'),
		faturamento: (d.faturamento || []).map((f) => `${f.empresa}: ${f.transacao}/${f.serie}${f.faturar_venda ? ` + venda ${f.transacao_venda}/${f.serie_venda}` : ''}`).join('; '),
	};
}

module.exports = {
	novoToken, TOKEN_VALIDO, mascararToken, lerSituacoes, formatarSituacoes, normalizar, paraColunas, deColunas, textoLog, resumo, sn,
};
