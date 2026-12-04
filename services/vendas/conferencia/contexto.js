const filiais = require('../../../utils/filiais_usuario');
const c = require('./comum');

/*
 * Contexto da conferência: parâmetros do sistema e da empresa da estação, status disponíveis, permissões do usuário
 * e caixas padronizadas (itens 5-15 e 22 do plano). Só o que a conferência precisa: o token da Datafrete não sai.
 */

// Permissões que o SAX Separação consulta para montar a tela (a API confere de novo em cada gravação)
const PERMISSOES = ['019.35', '019.19', '019.20', '580.02', '580.04', '580.05', '433.113'];

/** Parâmetros do sistema (principal.parametros) usados na separação. */
async function parametrosSistema(t = null) {
	const r = await c.primeira(`SELECT SEPAR_SUPERIOR, SEPARACAO_ESTOQUE_CODIGO_BARRA, PERMITE_DIGITACAO_SEPARACAO FROM ${c.PRI()}.parametros LIMIT 1`, {}, t);
	return {
		separar_acima: c.texto(r && r.SEPAR_SUPERIOR).toUpperCase() === 'S',
		decrementa: c.texto(r && r.SEPARACAO_ESTOQUE_CODIGO_BARRA).toUpperCase() === 'D',
		permite_digitacao: c.texto(r && r.PERMITE_DIGITACAO_SEPARACAO).toUpperCase() === 'S',
	};
}

/**
 * Parâmetros da empresa (empresa_parametros) da conferência. Sem linha: os padrões da tela (carrinho obrigatório,
 * "Caixa"); sem a tabela (base antiga), sem carrinho. Colunas novas (script_conferencia_api.sql): sem o script,
 * aceitar digitação = S e às cegas = N.
 */
async function parametrosEmpresa(filial, t = null) {
	const p = { com_carrinho: true, nome_carrinho: 'Caixa', aceita_digitacao: true, cega: false };
	try {
		const r = await c.primeira(`SELECT habilitar_separacao_caixa, nomenclatura_caixa FROM ${c.PRI()}.empresa_parametros WHERE empresa_id = :f`, { f: filial }, t);
		if (r) {
			p.com_carrinho = c.texto(r.habilitar_separacao_caixa).toUpperCase() !== 'N';
			if (c.texto(r.nomenclatura_caixa)) p.nome_carrinho = c.texto(r.nomenclatura_caixa);
		}
	} catch (e) {
		if (!c.tabelaNaoExiste(e)) throw e;
		p.com_carrinho = false;
		return p;
	}
	try {
		const r = await c.primeira(`SELECT conferencia_aceita_digitacao, conferencia_cega FROM ${c.PRI()}.empresa_parametros WHERE empresa_id = :f`, { f: filial }, t);
		if (r) {
			p.aceita_digitacao = c.texto(r.conferencia_aceita_digitacao).toUpperCase() !== 'N';
			p.cega = c.texto(r.conferencia_cega).toUpperCase() === 'S';
		}
	} catch (e) {
		if (!c.colunaNaoExiste(e)) throw e;
	}
	return p;
}

/** Empresa (principal.empresas) com os parâmetros da separação. null = não existe. */
async function empresa(filial, t = null) {
	const r = await c.primeira(`SELECT FILIAL, NOME_FANTASIA, RAZAO_SOCIAL, SETOR_PADRAO_SEPAR_PED, STATUS_PEDIDO_SEPAR_FINALIZADA,
			ESTOQUE_ZERADO, DECIMAL_PROD_QTDE_VENDAS, ATIVO FROM ${c.PRI()}.empresas WHERE FILIAL = :f`, { f: filial }, t);
	if (!r) return null;
	const pe = await parametrosEmpresa(filial, t);
	let volumes = false;
	let unidade = 'cm';
	try {
		const d = await c.primeira(`SELECT CARACTERISTICA_UNIDADEMEDIDA FROM ${c.PRI()}.integracao_datafrete WHERE EMPRESA_ID = :f AND ATIVO = 'S' LIMIT 1`, { f: filial }, t);
		if (d) {
			volumes = true;
			unidade = c.texto(d.CARACTERISTICA_UNIDADEMEDIDA).toUpperCase() === 'METRO' ? 'm' : 'cm';
		}
	} catch (e) {
		if (!c.tabelaNaoExiste(e)) throw e;
	}
	return {
		filial: Number(r.FILIAL),
		nome: c.texto(r.NOME_FANTASIA) || c.texto(r.RAZAO_SOCIAL),
		ativa: c.texto(r.ATIVO).toUpperCase() !== 'N',
		setor_padrao: Number(r.SETOR_PADRAO_SEPAR_PED) || 0,
		status_finalizada: Number(r.STATUS_PEDIDO_SEPAR_FINALIZADA) || 0,
		estoque_zerado: c.texto(r.ESTOQUE_ZERADO).toUpperCase() === 'S',
		casas_qtde: r.DECIMAL_PROD_QTDE_VENDAS === null || r.DECIMAL_PROD_QTDE_VENDAS === undefined ? 2 : Number(r.DECIMAL_PROD_QTDE_VENDAS),
		com_carrinho: pe.com_carrinho,
		nome_carrinho: pe.nome_carrinho,
		volumes_datafrete: volumes,
		unidade_dimensao: unidade,
		conferencia_aceita_digitacao: pe.aceita_digitacao,
		conferencia_cega: pe.cega,
	};
}

/**
 * Status disponíveis para conferência (empresa_param_status_conferencia); sem a tabela, a lista da separação; sem
 * nenhuma, todos (lista vazia). Linhas sem status (órfãos anulados) são ignoradas.
 */
async function statusDisponiveis(filial, t = null) {
	for (const tabela of ['empresa_param_status_conferencia', 'empresa_param_status_separacao']) {
		try {
			const l = await c.consultar(`SELECT status_id FROM ${c.PRI()}.${tabela} WHERE empresa_id = :f AND status_id IS NOT NULL ORDER BY status_id`, { f: filial }, t);
			return l.map((x) => Number(x.status_id));
		} catch (e) {
			if (!c.tabelaNaoExiste(e)) throw e;
		}
	}
	return [];
}

/**
 * Caixas padronizadas ativas da empresa (cadastro Caixas padronizadas, services/vendas/caixa_padrao.js ativas()):
 * medidas em cm. Sem a tabela (script_caixa_padrao.sql não aplicado), lista vazia.
 */
async function caixasPadrao(req, filial) {
	try {
		const l = await require('../caixa_padrao').ativas(filial, req);
		return l.map((x) => ({
			id: c.inteiro(x.id), codigo: c.texto(x.codigo) || null, nome: c.texto(x.nome), descricao: c.texto(x.descricao),
			comprimento: c.arred(x.comprimento, 2), largura: c.arred(x.largura, 2), altura: c.arred(x.altura, 2),
			tara: x.tara === null || x.tara === undefined ? null : c.arred(x.tara, 3),
		}));
	} catch (e) {
		if (c.tabelaNaoExiste(e)) return [];
		throw e;
	}
}

/** Empresa da estação, conferida: existe e está liberada para o usuário (403/404). */
async function empresaLiberada(req, filialInformada, t = null) {
	const filial = c.inteiro(filialInformada);
	if (filial <= 0) throw new c.ErroConferencia(422, 'empresa_obrigatoria', 'Informe a empresa da estação (parâmetro empresa).');
	if (!(await filiais.liberada(req, filial))) {
		throw new c.ErroConferencia(403, 'filial_nao_liberada', `A empresa ${filial} não está liberada para você. Peça a liberação em Cadastros > Colaboradores > Liberação de filial.`, { empresa: filial });
	}
	const e = await empresa(filial, t);
	if (!e) throw new c.ErroConferencia(404, 'empresa_nao_encontrada', `Empresa ${filial} não encontrada.`);
	return e;
}

async function permissoes(req) {
	const r = {};
	for (const codigo of PERMISSOES) r[codigo] = await c.temPermissao(req, codigo);
	return r;
}

/** GET /conferencia/contexto?empresa= */
async function contexto(req, filialInformada) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const e = await empresaLiberada(req, filialInformada);
	const perms = await permissoes(req);
	return {
		empresa: e,
		parametros: await parametrosSistema(),
		status_disponiveis: await statusDisponiveis(e.filial),
		caixas_padrao: await caixasPadrao(req, e.filial),
		permissoes: perms,
		pode_digitar_codigo: e.conferencia_aceita_digitacao || perms['580.05'],
		usuario: { codigo: Number(req.userId) || 0, apelido: await c.apelidoDe(req.userId) },
		supervisor: req.supervisor === 'S',
		trava: { sinal_s: c.SINAL_S, validade_s: c.VALIDADE_S },
	};
}

/** GET /conferencia/empresas: só as ativas e liberadas para o usuário. */
async function empresas(req) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const cond = await filiais.condicao(req, 'FILIAL');
	const l = await c.consultar(`SELECT FILIAL, NOME_FANTASIA, RAZAO_SOCIAL FROM ${c.PRI()}.empresas WHERE ATIVO = 'S'${cond} ORDER BY FILIAL`);
	return l.map((r) => ({ filial: Number(r.FILIAL), nome: c.texto(r.NOME_FANTASIA) || c.texto(r.RAZAO_SOCIAL) }));
}

/** GET /conferencia/setores: setores ativos. */
async function setores(req) {
	await c.exigirPermissao(req, '019.35', 'separar e conferir pedidos com leitor no MaestriaTech Separação');
	const l = await c.consultar(`SELECT CODIGO, NOME FROM ${c.PRI()}.setores WHERE ATIVO = 'S' ORDER BY CODIGO`);
	return l.map((r) => ({ codigo: Number(r.CODIGO), nome: c.texto(r.NOME) }));
}

/** Setor ativo (inexistente ou inativo vira 0 = estoque de todos os setores), como o LocalizaSetor do desktop. */
async function setor(codigo, t = null) {
	const cod = Number(codigo) || 0;
	if (cod <= 0) return { codigo: 0, nome: '' };
	const r = await c.primeira(`SELECT NOME FROM ${c.PRI()}.setores WHERE ATIVO = 'S' AND CODIGO = :cod`, { cod }, t);
	return r ? { codigo: cod, nome: c.texto(r.NOME) } : { codigo: 0, nome: '' };
}

module.exports = { PERMISSOES, parametrosSistema, parametrosEmpresa, empresa, statusDisponiveis, caixasPadrao, empresaLiberada, permissoes, contexto, empresas, setores, setor };
