const crypto = require('crypto');
const c = require('./catalogo');
const { lerListaIps: lerIps } = require('../token_integracao');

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

/** Só o começo (tokens guardados só com o hash têm o prefixo de 8 caracteres). */
const mascararPrefixo = (prefixo) => (prefixo ? `${String(prefixo).slice(0, 8)}…` : '');

const TIPOS = ['APLICACAO', 'INTEGRACAO'];
const DATA = /^\d{4}-\d{2}-\d{2}$/;

/** 'AAAA-MM-DD' válida ou null; Date → 'AAAA-MM-DD'. */
function data(v) {
	if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
	const t = String(v ?? '').trim().slice(0, 10);
	if (!DATA.test(t)) return null;
	const d = new Date(`${t}T00:00:00`);
	return Number.isNaN(d.getTime()) ? null : t;
}

/** Data e hora local "AAAA-MM-DD HH:MM:SS" (o Date do banco viraria UTC no JSON e a tela mostraria a hora errada). */
function dataHora(v) {
	if (!v) return null;
	const d = v instanceof Date ? v : new Date(String(v).replace(' ', 'T'));
	if (Number.isNaN(d.getTime())) return String(v);
	const z = (n) => String(n).padStart(2, '0');
	return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`;
}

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
 * Pedido da tela → { dados, problemas }. A senha só muda quando vem preenchida (ou com limpar_senha). O token não é
 * alterado por aqui (só por "Gerar novo token"); num parâmetro novo de aplicação pode vir digitado (ou é gerado).
 * Permissões por recurso e as listas de empresas, marcas, fornecedores, setores e centros de custo não são mais
 * gravadas pela tela: na API valem as permissões e restrições do usuário (as colunas ficam para a API do desktop).
 */
function normalizar(pedido, { novo, tipoAtual = null }) {
	const p = pedido && typeof pedido === 'object' ? pedido : {};
	const problemas = [];
	const L = c.LIMITES;

	const descricao = texto(p.descricao);
	if (!descricao) problemas.push('Informe a descrição.');
	else if (descricao.length > L.descricao) problemas.push(`A descrição tem no máximo ${L.descricao} caracteres.`);

	const tipo = novo ? (TIPOS.includes(p.tipo) ? p.tipo : 'APLICACAO') : tipoAtual;

	let token;
	if (novo && tipo === 'APLICACAO') {
		token = texto(p.token) || novoToken();
		if (!TOKEN_VALIDO.test(token)) problemas.push('O token deve ter 51 caracteres: 25 letras ou números, um ponto e mais 25 letras ou números. Use Gerar token.');
	}

	const usuario = texto(p.usuario);
	if (usuario.length > L.usuario) problemas.push(`O usuário do Basic Auth tem no máximo ${L.usuario} caracteres.`);
	let senha;
	if (ehS(p.limpar_senha)) senha = null;
	else if (texto(p.senha)) senha = texto(p.senha);
	if (senha && senha.length > L.senha) problemas.push(`A senha do Basic Auth tem no máximo ${L.senha} caracteres.`);

	const listas = {};
	for (const nome of c.LISTAS_EDITAVEIS) {
		const def = c.LISTAS[nome];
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

	// Segurança (vale para os tokens de integração)
	const colaborador = inteiro(p.colaborador_id);
	if (tipo === 'INTEGRACAO' && !colaborador) problemas.push('Escolha o usuário de integração do token (ou crie um).');
	const validade = texto(p.validade) ? data(p.validade) : null;
	if (texto(p.validade) && !validade) problemas.push('Validade: informe uma data válida.');
	const direto = texto(p.direto_ate) ? data(p.direto_ate) : null;
	if (texto(p.direto_ate) && !direto) problemas.push('Token direto aceito até: informe uma data válida.');
	let limite = null;
	if (texto(p.limite_minuto)) {
		limite = Number(p.limite_minuto);
		if (!Number.isInteger(limite) || limite < 1 || limite > L.limite_minuto) {
			problemas.push(`Limite por minuto: informe um número inteiro de 1 a ${L.limite_minuto} (vazio = padrão de ${L.limite_padrao}).`);
			limite = null;
		}
	}
	const ips = lerIps(p.ips_permitidos);
	if (ips.invalidos.length) problemas.push(`IPs permitidos: não reconhecido(s) ${ips.invalidos.join(', ')}. Use IPs (200.1.2.3) ou faixas (200.1.2.0/24), separados por vírgula.`);
	const ipsTexto = ips.itens.join(', ');
	if (ipsTexto.length > L.ips) problemas.push(`IPs permitidos: no máximo ${L.ips} caracteres.`);

	const dados = {
		descricao, tipo, token, usuario: usuario || null, senha,
		ativo: sn(p.ativo ?? 'S'),
		fila_ativa: sn(p.fila_ativa),
		pedido_fila: umDe(p.pedido_fila, c.PEDIDO_FILA, 'TODOS'),
		produto_fila: umDe(p.produto_fila, c.PRODUTO_FILA, 'DESTACADO'),
		atualizar_cliente: sn(p.atualizar_cliente ?? 'S'),
		identificacao: umDe(p.identificacao, c.IDENTIFICACOES, 'CODIGO'),
		situacoes_compra: lerSituacoes(Array.isArray(p.situacoes_compra) ? p.situacoes_compra.join(',') : p.situacoes_compra),
		situacoes_venda: lerSituacoes(Array.isArray(p.situacoes_venda) ? p.situacoes_venda.join(',') : p.situacoes_venda),
		colaborador_id: tipo === 'INTEGRACAO' ? colaborador : null,
		validade, direto_ate: direto, limite_minuto: limite, ips_permitidos: ipsTexto || null,
		listas,
		faturamento,
	};
	return { dados, problemas };
}

/** Dados normalizados → colunas de parametro_api_sax (a senha só entra quando muda; o token, só na inclusão). */
function paraColunas(d) {
	const colunas = {
		DESCRICAO: d.descricao, USERNAME: d.usuario, ATIVO: d.ativo, FILA_ATIVA: d.fila_ativa, PEDIDO_FILA: d.pedido_fila,
		PRODUTO_FILA: d.produto_fila, ATUALIZAR_DADOS_CLIENTE_PEDIDO: d.atualizar_cliente, IDENTIFICACAO_PRODUTO: d.identificacao,
		SITUACOES_PEDIDO_COMPRA: formatarSituacoes(d.situacoes_compra), SITUACOES_PEDIDO_VENDA: formatarSituacoes(d.situacoes_venda),
		COLABORADOR_ID: d.colaborador_id, VALIDADE: d.validade, ACEITA_TOKEN_DIRETO_ATE: d.direto_ate,
		LIMITE_MINUTO: d.limite_minuto, IPS_PERMITIDOS: d.ips_permitidos,
	};
	if (d.senha !== undefined) colunas.PASSWORD = d.senha;
	return colunas;
}

/** Linha de parametro_api_sax → dados da tela (sem a senha e sem o token completo). */
function deColunas(r) {
	return {
		id: r.ID, descricao: r.DESCRICAO || '', tipo: r.TIPO || 'APLICACAO',
		mascarado: r.TOKEN ? mascararToken(r.TOKEN) : mascararPrefixo(r.TOKEN_PREFIXO), pode_mostrar: !!(r.TOKEN || r.TOKEN_CIFRADO),
		usuario: r.USERNAME || '', possui_senha: !!r.PASSWORD,
		ativo: sn(r.ATIVO ?? 'S'), fila_ativa: sn(r.FILA_ATIVA), pedido_fila: umDe(r.PEDIDO_FILA, c.PEDIDO_FILA, 'TODOS'),
		produto_fila: umDe(r.PRODUTO_FILA, c.PRODUTO_FILA, 'DESTACADO'), atualizar_cliente: sn(r.ATUALIZAR_DADOS_CLIENTE_PEDIDO ?? 'S'),
		identificacao: umDe(r.IDENTIFICACAO_PRODUTO, c.IDENTIFICACOES, 'CODIGO'),
		situacoes_compra: lerSituacoes(r.SITUACOES_PEDIDO_COMPRA), situacoes_venda: lerSituacoes(r.SITUACOES_PEDIDO_VENDA),
		colaborador_id: r.COLABORADOR_ID ? Number(r.COLABORADOR_ID) : null,
		validade: data(r.VALIDADE), direto_ate: data(r.ACEITA_TOKEN_DIRETO_ATE),
		limite_minuto: r.LIMITE_MINUTO ? Number(r.LIMITE_MINUTO) : null, ips_permitidos: r.IPS_PERMITIDOS || '',
		anterior_ate: dataHora(r.TOKEN_ANTERIOR_ATE),
		ultimo_uso: dataHora(r.ULTIMO_USO), ultimo_ip: r.ULTIMO_IP || '', ultima_forma: r.ULTIMA_FORMA || '',
	};
}

/** Texto do log do desktop (sem o token, que é a credencial). */
const textoLog = (id, descricao) => `PARAMETRO MaestriaTech API ${id}/${descricao || ''}`;

const ROTULO_TIPO = { APLICACAO: 'Aplicação', INTEGRACAO: 'Integração' };
const dataBr = (v) => (v ? String(v).slice(0, 10).split('-').reverse().join('/') : '');

/** Resumo para a auditoria: o que mudou, sem token nem senha em claro. */
function resumo(d) {
	if (!d) return null;
	const lista = (nome) => (d.listas && d.listas[nome] ? d.listas[nome].join(', ') : '');
	return {
		descricao: d.descricao, tipo: ROTULO_TIPO[d.tipo] || d.tipo, usuario: d.usuario || '', ativo: d.ativo, fila_ativa: d.fila_ativa,
		pedido_fila: d.pedido_fila, produto_fila: d.produto_fila, atualizar_cliente: d.atualizar_cliente, identificacao: d.identificacao,
		situacoes_compra: d.situacoes_compra.join(', '), situacoes_venda: d.situacoes_venda.join(', '),
		colaborador: d.colaborador_id || '', validade: dataBr(d.validade), direto_ate: dataBr(d.direto_ate),
		limite_minuto: d.limite_minuto || '', ips_permitidos: d.ips_permitidos || '',
		setores_fila: lista('setores_fila'), tabelas_preco: lista('tabelas_preco'),
		faturamento: (d.faturamento || []).map((f) => `${f.empresa}: ${f.transacao}/${f.serie}${f.faturar_venda ? ` + venda ${f.transacao_venda}/${f.serie_venda}` : ''}`).join('; '),
	};
}

module.exports = {
	novoToken, TOKEN_VALIDO, TIPOS, ROTULO_TIPO, mascararToken, mascararPrefixo, lerSituacoes, formatarSituacoes, normalizar, paraColunas, deColunas, textoLog, resumo, sn, data, dataHora,
};
