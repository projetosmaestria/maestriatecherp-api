const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const conf = require('./configuracao');

/*
 * Contrato próprio do cliente com os Correios (integracao_cliente_correio_api; no desktop, "Integração Correios API" da consulta
 * de clientes, permissão 433.110): acesso, remetente e dados do título a receber do frete. Ativo, a etiqueta das notas do cliente
 * sai por ele. A tabela não impede dois contratos do mesmo cliente: vale o ativo mais antigo (como em dados.js) e, ao gravar um
 * ativo, os outros são desativados.
 */

const { texto, n, sn } = conf;
// Vínculos do título: [coluna, consulta do nome, rótulo]
const VINCULOS = {
	tipo: ['TIPO_RECEBIMENTO_ID', () => `SELECT TRIM(NOME) nome, IFNULL(ATIVO, 'S') ativo FROM ${b.FIN()}.tip_rece WHERE CODIGO = :c`, 'Tipo de recebimento'],
	plano: ['PLANO_FINANCEIRO_ID', () => `SELECT TRIM(NOME) nome, 'S' ativo FROM ${b.PRI()}.plano_financeiro WHERE CODIGO = :c`, 'Plano financeiro'],
	centro: ['CENTRO_CUSTO_ID', () => `SELECT TRIM(NOME) nome, 'S' ativo FROM ${b.PRI()}.centro_custo WHERE CODIGO = :c`, 'Centro de custo'],
	projeto: ['PROJETO_ID', () => `SELECT TRIM(DESCRICAO) nome, 'S' ativo FROM ${b.PUB()}.projeto WHERE ID_PROJETO = :c`, 'Projeto'],
	atividade: ['ATIVIDADE_ID', () => `SELECT TRIM(DESCRICAO) nome, 'S' ativo FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :c`, 'Atividade'],
};
const ROTULOS = {
	ativo: 'Contrato ativo', usuario: 'Usuário', senha: 'Senha', cartao: 'Cartão de postagem', ...Object.fromEntries(Object.entries(conf.REMETENTE).map(([k, [r]]) => [k, r])),
	gerar: 'Gerar título a receber do frete', acrescimo: 'Acréscimo (%)', dias: 'Dias para o vencimento', tipo: 'Tipo de recebimento', plano: 'Plano financeiro', centro: 'Centro de custo',
	projeto: 'Projeto', atividade: 'Atividade', empresa: 'Empresa do título',
};

/** Contrato gravado, com a senha (uso interno). Sem contrato, os valores iniciais e id 0. */
async function doCliente(cliente, t = null) {
	const linhas = await b.consultar(`SELECT * FROM ${b.PRI()}.integracao_cliente_correio_api WHERE CLIENTE_ID = :cliente ORDER BY ATIVO = 'S' DESC, ID${t ? ' FOR UPDATE' : ''}`, { cliente }, t);
	const l = linhas[0] || {};
	const saida = {
		id: n(l.ID), outros: linhas.slice(1).map((x) => ({ id: n(x.ID), ativo: sn(x.ATIVO) })), ativo: l.ID ? sn(l.ATIVO) : 'S', usuario: texto(l.ID_CORREIO_API), senha: texto(l.SENHA_CORREIO_API),
		cartao: texto(l.CARTAO_POSTAGEM),
		remetente: {
			nome: texto(l.NOME_REMETENTE), logradouro: texto(l.LOGRADOURO_REMETENTE), numero: texto(l.NUMERO_REMETENTE), complemento: texto(l.COMPLEMENTO_REMETENTE), bairro: texto(l.BAIRRO_REMETENTE),
			cidade: texto(l.CIDADE_REMETENTE), uf: texto(l.ESTADO_REMETENTE), cep: regras.digitos(l.CEP_REMETENTE),
		},
		gerar: sn(l.GERAR_CONTA_RECEBER), acrescimo: n(l.PERCENTUAL_SPREAD), dias: l.ID ? n(l.DIAS_VENCIMENTO_CONTA_RECEBER) : 1,
		empresa: !l.ID || l.EMPRESA_NOTA_FISCAL_CONTA_RECEBER === 'S' ? 0 : n(l.EMPRESA_CONTA_RECEBER_ID),
	};
	for (const [k, [coluna, sql]] of Object.entries(VINCULOS)) {
		const codigo = n(l[coluna]);
		const [r] = codigo ? await b.consultar(sql(), { c: codigo }, t) : [];
		saida[k] = codigo ? { codigo, nome: r ? texto(r.nome) : '' } : null;
	}
	return saida;
}

/** Dados da janela, sem a senha. `liberadas`: null (todas) ou os códigos das empresas do usuário. */
async function paraTela(cliente, c, liberadas) {
	const { senha, outros, ...resto } = c;
	const [[cad], empresas] = await Promise.all([
		b.consultar(`SELECT NOME nome, ENDERECO logradouro, NUMERO numero, COMPLEMENTO complemento, BAIRRO bairro, CIDADE cidade, ESTADO uf, CEP cep FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente`, { cliente }),
		b.consultar(`SELECT FILIAL codigo, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome FROM ${b.PRI()}.empresas ORDER BY FILIAL`),
	]);
	const cadastro = Object.fromEntries(Object.entries(cad || {}).map(([k, v]) => [k, k === 'cep' ? regras.digitos(v) : texto(v)]));
	const falta = conf.faltaNoRemetente(c.remetente);
	return {
		...resto, configurado: c.id > 0, acesso_configurado: !!senha, contratos_a_mais: outros.length, cadastro,
		empresas: empresas.map((e) => ({ codigo: n(e.codigo), nome: texto(e.nome) })).filter((e) => liberadas === null || liberadas.includes(e.codigo) || e.codigo === c.empresa),
		avisos: c.id && c.ativo === 'S' && falta.length ? [`Remetente incompleto: ${falta.join(', ')}. Sem isso a etiqueta não é gerada.`] : [],
	};
}

const numero = (v) => { const t = texto(v).replace(',', '.'); return t === '' ? 0 : Number(t); };

/** Confere o corpo: { dados, problemas }. O que não veio mantém o gravado. */
async function montar(corpo, atual, liberadas) {
	const c = corpo || {};
	const acesso = conf.lerAcesso(c, atual);
	const remetente = conf.lerRemetente(c.remetente, atual.remetente);
	const problemas = [...acesso.problemas, ...remetente.problemas];
	const dados = {
		ativo: c.ativo === undefined ? atual.ativo : sn(c.ativo), acesso, remetente: remetente.valores, gerar: c.gerar === undefined ? atual.gerar : sn(c.gerar),
		acrescimo: c.acrescimo === undefined ? atual.acrescimo : numero(c.acrescimo), dias: c.dias === undefined ? atual.dias : numero(c.dias), empresa: c.empresa === undefined ? atual.empresa : numero(c.empresa),
	};
	if (dados.ativo === 'S') problemas.push(...conf.faltaNoAcesso(acesso).map((f) => `Informe ${f}`));
	if (!(dados.acrescimo >= 0 && dados.acrescimo <= 999.99)) problemas.push('Acréscimo: informe um percentual de 0 a 999,99');
	else dados.acrescimo = regras.r2(dados.acrescimo);
	if (!Number.isInteger(dados.dias) || dados.dias < 0 || dados.dias > 365) problemas.push('Dias para o vencimento: informe de 0 a 365');
	for (const [k, [, sql, rotulo]] of Object.entries(VINCULOS)) {
		const antes = atual[k] ? atual[k].codigo : 0;
		dados[k] = c[k] === undefined ? antes : numero(c[k]);
		if (!Number.isInteger(dados[k]) || dados[k] < 0) { problemas.push(`${rotulo}: código inválido`); dados[k] = 0; continue; }
		if (!dados[k]) continue;
		const [r] = await b.consultar(sql(), { c: dados[k] });
		if (!r) problemas.push(`${rotulo}: código ${dados[k]} não encontrado`);
		else if (r.ativo === 'N' && dados[k] !== antes) problemas.push(`${rotulo}: ${texto(r.nome)} está inativo`);
	}
	if (dados.atividade) {
		if (!dados.projeto) problemas.push('Atividade: informe também o projeto');
		else if (!(await b.consultar(`SELECT 1 ok FROM ${b.PUB()}.projeto_atividades WHERE ID_ATIVIDADE = :a AND LIG_ID_PROJETO = :p`, { a: dados.atividade, p: dados.projeto })).length) problemas.push('Atividade: não é do projeto escolhido');
	}
	if (dados.empresa) {
		const [e] = Number.isInteger(dados.empresa) ? await b.consultar(`SELECT FILIAL f FROM ${b.PRI()}.empresas WHERE FILIAL = :f`, { f: dados.empresa }) : [];
		if (!e || (liberadas !== null && dados.empresa !== atual.empresa && !liberadas.includes(dados.empresa))) problemas.push('Empresa do título: não encontrada ou não liberada para você');
	}
	if (dados.gerar === 'S') {
		if (!dados.tipo) problemas.push('Para gerar o título, informe o tipo de recebimento');
		if (!dados.plano) problemas.push('Para gerar o título, informe o plano financeiro');
	}
	return { dados, problemas };
}

/** Grava e devolve { id, desativados }. O cliente fica travado: dois usuários não criam dois contratos. */
async function gravar(cliente, d) {
	return b.emTransacao(null, async (t) => {
		await b.consultar(`SELECT CODIGO FROM ${b.PUB()}.cad_clie WHERE CODIGO = :cliente FOR UPDATE`, { cliente }, t);
		const atual = await doCliente(cliente, t);
		const r = d.remetente;
		const campos = {
			ID_CORREIO_API: d.acesso.usuario, SENHA_CORREIO_API: d.acesso.senha, CARTAO_POSTAGEM: d.acesso.cartao, ATIVO: d.ativo, NOME_REMETENTE: r.nome, LOGRADOURO_REMETENTE: r.logradouro, NUMERO_REMETENTE: r.numero,
			COMPLEMENTO_REMETENTE: r.complemento, BAIRRO_REMETENTE: r.bairro, CEP_REMETENTE: r.cep, CIDADE_REMETENTE: r.cidade, ESTADO_REMETENTE: r.uf, GERAR_CONTA_RECEBER: d.gerar, PERCENTUAL_SPREAD: d.acrescimo,
			DIAS_VENCIMENTO_CONTA_RECEBER: d.dias, EMPRESA_NOTA_FISCAL_CONTA_RECEBER: d.empresa ? 'N' : 'S', EMPRESA_CONTA_RECEBER_ID: d.empresa, ...Object.fromEntries(Object.entries(VINCULOS).map(([k, [coluna]]) => [coluna, d[k] || null])),
			...(d.acesso.mudou || !atual.id ? { TOKEN_CORREIO_API: '', VALIDADE_TOKEN_CORREIO_API: null } : {}),
		};
		const nomes = Object.keys(campos);
		let { id } = atual;
		if (id) await b.executar(`UPDATE ${b.PRI()}.integracao_cliente_correio_api SET ${nomes.map((k) => `${k} = :${k}`).join(', ')} WHERE ID = :id`, { ...campos, id }, t);
		else id = await b.inserir(`INSERT INTO ${b.PRI()}.integracao_cliente_correio_api (CLIENTE_ID, ${nomes.join(', ')}) VALUES (:cliente, ${nomes.map((k) => `:${k}`).join(', ')})`, { ...campos, cliente }, t);
		const repetidos = d.ativo === 'S' ? atual.outros.filter((o) => o.ativo === 'S').map((o) => o.id) : [];
		if (repetidos.length) await b.executar(`UPDATE ${b.PRI()}.integracao_cliente_correio_api SET ATIVO = 'N' WHERE ID IN (:repetidos)`, { repetidos }, t);
		return { id: n(id), criado: !atual.id, desativados: repetidos.length };
	});
}

function paraLog(c, senhaNova = '') {
	const nome = (x) => (x ? `${x.codigo}${x.nome ? ` - ${x.nome}` : ''}` : '');
	return {
		ativo: c.ativo, usuario: c.usuario, senha: senhaNova || (c.senha ? 'configurada' : ''), cartao: c.cartao, ...c.remetente, gerar: c.gerar, acrescimo: c.acrescimo, dias: c.dias,
		...Object.fromEntries(Object.keys(VINCULOS).map((k) => [k, nome(c[k])])), empresa: c.empresa || 'A mesma da nota',
	};
}

module.exports = { ROTULOS, doCliente, paraTela, montar, gravar, paraLog };
