const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const http = require('./cliente_http');

/*
 * Configuração dos Correios da empresa (Integrações > Correios): colunas CORREIO_* de `empresas`, empresa_transportadora_correios
 * e embalagens_correios_empresa, as mesmas do SAX desktop (uFrmParametrosCorreios). Não altera o que ficou só no desktop: login
 * antigo, ambiente, código administrativo, diretoria, impressoras, impressão automática, adicionais gerais e logística reversa.
 * A senha é gravada como o desktop lê e nunca sai daqui; aqui também ficam as regras comuns ao contrato do cliente (contrato_cliente.js).
 */

const SUGESTOES = [{ codigo: '03298', descricao: 'PAC' }, { codigo: '03220', descricao: 'SEDEX' }];
const ADICIONAIS = {
	'000': 'Não informado', '001': 'Aviso de recebimento (AR)', '002': 'Mão própria', '011': 'Entrega no vizinho', '019': 'Valor declarado (SEDEX)',
	'021': 'Aviso de recebimento eletrônico', '025': 'Registro nacional', '035': 'Valor declarado (carta registrada)', '057': 'Grandes formatos', '064': 'Valor declarado (PAC)',
	'065': 'Valor declarado (Mini Envios)',
};
const MAX_LINHAS = 200;
const REMETENTE = {
	nome: ['Nome do remetente', 100], logradouro: ['Endereço do remetente', 100], numero: ['Número do remetente', 10], complemento: ['Complemento do remetente', 100],
	bairro: ['Bairro do remetente', 100], cidade: ['Cidade do remetente', 100], uf: ['UF do remetente', 2], cep: ['CEP do remetente', 8],
};
const OBRIGATORIOS_REMETENTE = { nome: 'nome', cep: 'CEP', logradouro: 'endereço', numero: 'número', bairro: 'bairro', cidade: 'cidade', uf: 'UF' };

const texto = (v) => String(Buffer.isBuffer(v) ? v.toString('latin1') : v ?? '').trim();
const n = (v) => Number(v) || 0;
const sn = (v) => (v === true || v === 'S' ? 'S' : 'N');

// ---------- Regras comuns à empresa e ao contrato do cliente ----------

/** Campo que não veio mantém o atual. */
function lerRemetente(corpo, atual = {}) {
	const c = corpo && typeof corpo === 'object' ? corpo : {};
	const problemas = [];
	const valores = {};
	for (const [k, [rotulo, limite]] of Object.entries(REMETENTE)) {
		let v = texto(c[k] === undefined ? atual[k] : c[k]);
		if (k === 'cep') v = regras.digitos(v);
		if (k === 'uf') v = v.toUpperCase();
		if (v.length > limite) problemas.push(`${rotulo}: use até ${limite} caracteres`);
		valores[k] = v;
	}
	if (valores.cep && !regras.cepValido(valores.cep)) problemas.push('CEP do remetente inválido (use os 8 números)');
	if (valores.uf && !regras.UFS.has(valores.uf)) problemas.push('UF do remetente inválida');
	return { valores, problemas };
}
const faltaNoRemetente = (r) => Object.entries(OBRIGATORIOS_REMETENTE).filter(([k]) => !texto(r[k])).map(([, nome]) => nome);

/** Usuário, senha e cartão. Senha vazia mantém a gravada; `mudou` manda descartar o token guardado. */
function lerAcesso(corpo, atual) {
	const c = corpo || {};
	const problemas = [];
	const usuario = texto(c.usuario === undefined ? atual.usuario : c.usuario);
	const cartao = texto(c.cartao === undefined ? atual.cartao : c.cartao);
	const nova = texto(c.senha);
	if (usuario.length > 100) problemas.push('Usuário dos Correios: use até 100 caracteres');
	if (nova.length > 255) problemas.push('Senha (código de acesso): use até 255 caracteres');
	if (cartao && !/^\d{1,50}$/.test(cartao)) problemas.push('Cartão de postagem: use só números');
	const senha = nova || atual.senha;
	return { usuario, senha, cartao, senha_nova: !!nova && nova !== atual.senha, mudou: usuario !== atual.usuario || cartao !== atual.cartao || senha !== atual.senha, problemas };
}
const faltaNoAcesso = (a) => [['usuario', 'o usuário'], ['senha', 'a senha'], ['cartao', 'o cartão de postagem']].filter(([k]) => !a[k]).map(([, nome]) => nome);

/** Pede só o acesso (token), sem criar etiqueta nem gravar. */
async function testarAcesso(acesso) {
	const falta = faltaNoAcesso(acesso);
	if (falta.length) return { ok: false, motivo: `Informe ${falta.join(', ')}.` };
	try {
		const r = await http.autenticar(acesso);
		return { ok: true, validade: r.validade, token: r.token };
	} catch (e) {
		if (!(e instanceof http.ErroCorreios)) throw e;
		return { ok: false, motivo: e.codigo === 'nao_liberado' ? 'As chamadas aos Correios ainda não estão liberadas neste servidor. Peça a liberação ao suporte da MaestriaTech.' : e.message, nao_liberado: e.codigo === 'nao_liberado' };
	}
}

// ---------- Leitura ----------

async function transportadoras(empresa, t = null) {
	const l = await b.consultar(`SELECT e.TRANSPORTADORA_ID codigo, TRIM(COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), f.RAZAO_SOCIAL)) nome, TRIM(e.CODIGO_SERVICO_CORREIO) servico,
		TRIM(e.SERVICO_ADICIONAL) adicional, e.DECLARAR_VALOR declarar FROM ${b.PRI()}.empresa_transportadora_correios e LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = e.TRANSPORTADORA_ID
		WHERE e.EMPRESA_ID = :empresa ORDER BY nome, e.Id`, { empresa }, t);
	return l.map((x) => ({ transportadora: n(x.codigo), nome: texto(x.nome), servico: texto(x.servico), adicional: texto(x.adicional) || '000', declarar: sn(x.declarar) }));
}

async function embalagens(empresa, t = null) {
	const l = await b.consultar(`SELECT ID id, TIPO_EMBALAGEM tipo, ALTURA altura, LARGURA largura, COMPRIMENTO comprimento, DIAMETRO diametro, PADRAO padrao
		FROM ${b.PRI()}.embalagens_correios_empresa WHERE EMPRESA_ID = :empresa ORDER BY ID`, { empresa }, t);
	return l.map((x) => ({ id: n(x.id), tipo: x.tipo, altura: n(x.altura), largura: n(x.largura), comprimento: n(x.comprimento), diametro: n(x.diametro), padrao: sn(x.padrao) }));
}

/** Configuração gravada, com a senha (uso interno: a tela recebe paraTela). null = empresa não existe. */
async function daEmpresa(empresa, t = null) {
	const [e] = await b.consultar(`SELECT * FROM ${b.PRI()}.empresas WHERE FILIAL = :empresa`, { empresa }, t);
	if (!e) return null;
	const [lista, caixas] = await Promise.all([transportadoras(empresa, t), embalagens(empresa, t)]);
	return {
		empresa_id: n(empresa), ativo: n(e.CORREIO_ATIVO) === 1 ? 'S' : 'N', usuario: texto(e.ID_CORREIO_API), senha: texto(e.SENHA_CORREIO_API), cartao: texto(e.CORREIO_NUMERO_CARTAO_POSTAGEM),
		contrato: texto(e.CORREIO_NUMERO_CONTRATO),
		remetente: {
			nome: texto(e.CORREIO_NOME_REMETENTE), logradouro: texto(e.CORREIO_LOGRADOURO_REMETENTE), numero: texto(e.CORREIO_NUMERO_REMETENTE), complemento: texto(e.CORREIO_COMPLEMENTO_REMETENTE),
			bairro: texto(e.CORREIO_BAIRRO_REMETENTE), cidade: texto(e.CORREIO_CIDADE_REMETENTE), uf: texto(e.CORREIO_ESTADO_REMETENTE), cep: texto(e.CORREIO_CEP_ORIGEM),
		},
		plp_automatica: sn(e.GERAR_PLP_AUTOMATICA_CORREIOS), informar_diametro: sn(e.INFORMAR_DIAMETRO_CORREIO_API), transportadoras: lista, embalagens: caixas,
		empresa: {
			cnpj: regras.digitos(e.CNPJ), nome: texto(e.NOME_FANTASIA) || texto(e.RAZAO_SOCIAL), logradouro: texto(e.ENDERECO), numero: texto(e.NUMERO), complemento: texto(e.COMPLEMENTO),
			bairro: texto(e.BAIRRO), cidade: texto(e.CIDADE), uf: texto(e.ESTADO), cep: regras.digitos(e.CEP),
		},
	};
}

/** O que ainda falta para a etiqueta sair, sem impedir a gravação. */
function avisos(c) {
	const lista = [];
	if (c.ativo === 'S') {
		const acesso = faltaNoAcesso(c);
		if (acesso.length) lista.push(`A integração está ligada, mas falta ${acesso.join(', ')}: a etiqueta não aparece nas notas.`);
		const rem = faltaNoRemetente(c.remetente);
		if (rem.length) lista.push(`Remetente incompleto: ${rem.join(', ')}.`);
		if (!c.transportadoras.length) lista.push('Nenhuma transportadora ligada a um serviço dos Correios.');
	}
	if (!http.liberado()) lista.push('As chamadas aos Correios ainda não estão liberadas neste servidor. Peça a liberação ao suporte da MaestriaTech.');
	return lista;
}

/** Dados da tela: sem a senha. */
async function paraTela(c) {
	const { senha, ...resto } = c;
	const doDesktop = await b.consultar(`SELECT TRIM(CODIGO) codigo, TRIM(DESCRICAO) descricao FROM ${b.PRI()}.servicos_correios_empresa WHERE EMPRESA_ID = :empresa ORDER BY DESCRICAO`, { empresa: c.empresa_id }).catch(() => []);
	const servicos = new Map([...SUGESTOES, ...doDesktop].filter((s) => s.codigo).map((s) => [s.codigo, s.descricao]));
	return {
		...resto, acesso_configurado: !!senha, servicos: [...servicos].map(([codigo, descricao]) => ({ codigo, descricao })), adicionais: ADICIONAIS,
		tipos: regras.EMBALAGENS, exigidas: regras.EXIGIDAS, avisos: avisos(c),
	};
}

// ---------- Gravação ----------

function lerTransportadoras(lista) {
	const problemas = [];
	const vistas = new Set();
	const linhas = lista.map((x, i) => {
		const l = { transportadora: Number(x && x.transportadora) || 0, servico: texto(x && x.servico).toUpperCase(), adicional: texto(x && x.adicional) || '000', declarar: sn(x && x.declarar) };
		const onde = `Transportadora da linha ${i + 1}`;
		if (!Number.isInteger(l.transportadora) || l.transportadora <= 0) problemas.push(`${onde}: escolha a transportadora`);
		else if (vistas.has(l.transportadora)) problemas.push(`${onde}: a transportadora ${l.transportadora} está repetida`);
		vistas.add(l.transportadora);
		if (!/^[0-9A-Z]{1,20}$/.test(l.servico)) problemas.push(`${onde}: informe o código do serviço`);
		if (!ADICIONAIS[l.adicional]) problemas.push(`${onde}: serviço adicional inválido`);
		return l;
	});
	return { linhas, problemas };
}

const chaveEmbalagem = (e) => [e.tipo, e.altura, e.largura, e.comprimento, e.diametro].map((v, i) => (i ? n(v).toFixed(2) : v)).join('|');

function lerEmbalagens(lista) {
	const problemas = [];
	const vistas = new Set();
	const linhas = lista.map((x, i) => {
		const { valores, erros } = regras.lerEmbalagem(x || {});
		const onde = `Embalagem da linha ${i + 1}`;
		problemas.push(...erros.map((e) => `${onde}: ${e.charAt(0).toLowerCase()}${e.slice(1).replace(/\.$/, '')}`));
		if (!erros.length) {
			const falta = regras.EXIGIDAS[valores.tipo].filter((k) => !(valores[k] > 0)).map((k) => regras.MEDIDAS[k]);
			if (falta.length) problemas.push(`${onde}: informe ${falta.join(', ')}`);
			if (vistas.has(chaveEmbalagem(valores))) problemas.push(`${onde}: repetida, com o mesmo tipo e as mesmas medidas`);
			vistas.add(chaveEmbalagem(valores));
		}
		return { ...valores, padrao: sn(x && x.padrao) };
	});
	if (linhas.filter((l) => l.padrao === 'S').length > 1) problemas.push('Embalagens: marque só uma como padrão');
	return { linhas, problemas };
}

/** Confere o corpo: { dados, problemas }. O que não veio mantém o gravado. */
async function montar(corpo, atual) {
	const c = corpo || {};
	const problemas = [];
	const acesso = lerAcesso(c, atual);
	const remetente = lerRemetente(c.remetente, atual.remetente);
	const opcao = (k) => (c[k] === undefined ? atual[k] : sn(c[k]));
	const dados = {
		ativo: opcao('ativo'), contrato: texto(c.contrato === undefined ? atual.contrato : c.contrato), acesso, remetente: remetente.valores, plp_automatica: opcao('plp_automatica'),
		informar_diametro: opcao('informar_diametro'), transportadoras: null, embalagens: null,
	};
	problemas.push(...acesso.problemas);
	if (dados.contrato && !/^\d{1,50}$/.test(dados.contrato)) problemas.push('Contrato: use só números');
	if (dados.ativo === 'S') problemas.push(...faltaNoAcesso(acesso).map((f) => `Para ligar, informe ${f}`));
	problemas.push(...remetente.problemas);
	for (const [campo, ler, nome] of [['transportadoras', lerTransportadoras, 'Transportadoras'], ['embalagens', lerEmbalagens, 'Embalagens']]) {
		if (c[campo] === undefined) continue;
		if (!Array.isArray(c[campo]) || c[campo].length > MAX_LINHAS) { problemas.push(`${nome}: envie uma lista com até ${MAX_LINHAS} linhas`); continue; }
		const r = ler(c[campo]);
		dados[campo] = r.linhas;
		problemas.push(...r.problemas);
	}
	const novas = [...new Set((dados.transportadoras || []).map((l) => l.transportadora))].filter((f) => f > 0 && !atual.transportadoras.some((x) => x.transportadora === f));
	if (novas.length) {
		const achadas = new Set((await b.consultar(`SELECT CODIGO c FROM ${b.PUB()}.cad_forn WHERE CODIGO IN (:novas)`, { novas })).map((l) => n(l.c)));
		problemas.push(...novas.filter((f) => !achadas.has(f)).map((f) => `Transportadora ${f} não encontrada no cadastro de fornecedores`));
	}
	return { dados, problemas };
}

async function gravar(empresa, d, atual) {
	await b.emTransacao(null, async (t) => {
		const r = d.remetente;
		await b.executar(`UPDATE ${b.PRI()}.empresas SET CORREIO_ATIVO = :ativo, ID_CORREIO_API = :usuario, SENHA_CORREIO_API = :senha, CORREIO_NUMERO_CARTAO_POSTAGEM = :cartao,
			CORREIO_NUMERO_CONTRATO = :contrato, CORREIO_NOME_REMETENTE = :nome, CORREIO_LOGRADOURO_REMETENTE = :logradouro, CORREIO_NUMERO_REMETENTE = :numero,
			CORREIO_COMPLEMENTO_REMETENTE = :complemento, CORREIO_BAIRRO_REMETENTE = :bairro, CORREIO_CIDADE_REMETENTE = :cidade, CORREIO_ESTADO_REMETENTE = :uf, CORREIO_CEP_ORIGEM = :cep,
			GERAR_PLP_AUTOMATICA_CORREIOS = :plp, INFORMAR_DIAMETRO_CORREIO_API = :diametro${d.acesso.mudou ? ", TOKEN_CORREIO_API = '', VALIDADE_TOKEN_CORREIO_API = NULL" : ''} WHERE FILIAL = :empresa`,
		{ empresa, ativo: d.ativo === 'S' ? 1 : 0, usuario: d.acesso.usuario, senha: d.acesso.senha, cartao: d.acesso.cartao, contrato: d.contrato, ...r, plp: d.plp_automatica, diametro: d.informar_diametro }, t);
		if (d.transportadoras) {
			const ficam = d.transportadoras.map((l) => l.transportadora);
			await b.executar(`DELETE FROM ${b.PRI()}.empresa_transportadora_correios WHERE EMPRESA_ID = :empresa${ficam.length ? ' AND TRANSPORTADORA_ID NOT IN (:ficam)' : ''}`, { empresa, ficam }, t);
			for (const l of d.transportadoras) {
				await b.executar(`INSERT INTO ${b.PRI()}.empresa_transportadora_correios (TRANSPORTADORA_ID, EMPRESA_ID, CODIGO_SERVICO_CORREIO, SERVICO_ADICIONAL, DECLARAR_VALOR)
					VALUES (:transportadora, :empresa, :servico, :adicional, :declarar)
					ON DUPLICATE KEY UPDATE CODIGO_SERVICO_CORREIO = VALUES(CODIGO_SERVICO_CORREIO), SERVICO_ADICIONAL = VALUES(SERVICO_ADICIONAL), DECLARAR_VALOR = VALUES(DECLARAR_VALOR)`, { ...l, empresa }, t);
			}
		}
		if (d.embalagens) {
			const gravadas = new Map(atual.embalagens.map((e) => [chaveEmbalagem(e), e]));
			const novas = new Map(d.embalagens.map((e) => [chaveEmbalagem(e), e]));
			for (const [k, e] of gravadas) if (!novas.has(k)) await b.executar(`DELETE FROM ${b.PRI()}.embalagens_correios_empresa WHERE ID = :id`, { id: e.id }, t);
			for (const [k, e] of novas) {
				const ja = gravadas.get(k);
				if (ja) await b.executar(`UPDATE ${b.PRI()}.embalagens_correios_empresa SET PADRAO = :padrao WHERE ID = :id`, { id: ja.id, padrao: e.padrao }, t);
				else {
					await b.inserir(`INSERT INTO ${b.PRI()}.embalagens_correios_empresa (EMPRESA_ID, TIPO_EMBALAGEM, ALTURA, LARGURA, COMPRIMENTO, DIAMETRO, PADRAO)
						VALUES (:empresa, :tipo, :altura, :largura, :comprimento, :diametro, :padrao)`, { ...e, empresa }, t);
				}
			}
		}
	});
}

/** Serviços do contrato, lidos dos Correios: { ok, servicos } ou { ok: false, motivo }. */
async function servicosDoContrato({ acesso, contrato, cnpj }) {
	if (!contrato) return { ok: false, motivo: 'Informe o número do contrato.' };
	if (cnpj.length !== 14) return { ok: false, motivo: 'A empresa está sem CNPJ no cadastro.' };
	const r = await testarAcesso(acesso);
	if (!r.ok) return r;
	try {
		return { ok: true, servicos: await http.servicos(r.token, { cnpj, contrato, cartao: acesso.cartao }) };
	} catch (e) {
		if (!(e instanceof http.ErroCorreios)) throw e;
		return { ok: false, motivo: e.message };
	}
}

const ROTULOS = {
	ativo: 'Integração ligada', usuario: 'Usuário', senha: 'Senha', cartao: 'Cartão de postagem', contrato: 'Contrato', ...Object.fromEntries(Object.entries(REMETENTE).map(([k, [r]]) => [k, r])),
	plp_automatica: 'Pré-lista automática', informar_diametro: 'Informar o diâmetro', transportadoras: 'Transportadoras', embalagens: 'Embalagens',
};
function paraLog(c, senhaNova = '') {
	const { senha, remetente } = c;
	return {
		ativo: c.ativo, usuario: c.usuario, senha: senhaNova || (senha ? 'configurada' : ''), cartao: c.cartao, contrato: c.contrato, ...remetente, plp_automatica: c.plp_automatica, informar_diametro: c.informar_diametro,
		transportadoras: c.transportadoras.map((l) => `${l.transportadora} - ${l.nome}: serviço ${l.servico}${l.adicional !== '000' ? `, adicional ${l.adicional}` : ''}${l.declarar === 'S' ? ', declara o valor' : ''}`).join('; '),
		embalagens: c.embalagens.map((e) => `${regras.EMBALAGENS[e.tipo] || e.tipo}${e.tipo === '001' && !e.altura ? '' : ` ${['altura', 'largura', 'comprimento', 'diametro'].filter((k) => e[k]).map((k) => `${k === 'diametro' ? 'ø ' : ''}${String(e[k]).replace('.', ',')}`).join(' x ')} cm`}${e.padrao === 'S' ? ' (padrão)' : ''}`).join('; '),
	};
}

module.exports = {
	SUGESTOES, ADICIONAIS, REMETENTE, ROTULOS, texto, n, sn, lerRemetente, faltaNoRemetente, lerAcesso, faltaNoAcesso, testarAcesso, daEmpresa, paraTela, avisos, montar, gravar, servicosDoContrato, paraLog,
};
