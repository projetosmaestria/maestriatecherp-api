const { QueryTypes } = require('sequelize');
const Permissoes = require('../../models/vendas/permissoes');
const PermissoesLog = require('../../models/vendas/permissoes_log');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const { emUso, referenciaBloqueada } = require('../../utils/usos');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosColaborador = require('./colaborador_filtros');
const ColaboradoresService = require('../../services/vendas/colaboradores');
const cadastro = require('../../services/vendas/colaborador_cadastro');
const acesso = require('../../services/vendas/colaborador_acesso');
const senhas = require('../../utils/senha_sax');
const acessoContador = require('../../services/geral/acesso_contador');
const projuris = require('../../utils/projuris_campo');
const colaboradorXkey = require('../../services/vendas/colaborador_xkey');

/*
 * Cadastros > Colaboradores (cad_vend). Regras do SAX desktop (CadVendedores.pas / Vendedores.pas):
 *   - 003.02 Novo, 003.03 Alterar, 003.04 Excluir, 003.07 Data de ativação;
 *   - supervisor, acesso ao sistema, bloqueado, gerar crédito em conta e grupo de usuário: só supervisor altera;
 *   - dados de recursos humanos: permissão 1011 (.01 ver, .02 alterar) — sem ela a API não devolve nem grava;
 *   - obrigatórios: CPF/CNPJ válido, RG, nome, apelido (único, sem diferenciar maiúsculas), CEP, cidade, UF, telefone;
 *   - colaborador novo nasce com a senha em branco já vencida (troca obrigatória no primeiro acesso);
 *   - colaborador novo com acesso ao sistema exige o usuário da Xkey (login pelo e-mail e senha da Xkey);
 *   - exclusão bloqueada para o XKEYSTI, o próprio usuário e quem tem movimento (409, o caminho é inativar).
 * GET /colaborador continua aberto (busca de ~20 telas e do aplicativo), com o mesmo formato { total, data }.
 */

const PERMISSAO = { novo: '003.02', alterar: '003.03', excluir: '003.04', ativacao: '003.07', rh_ver: '1011.01', rh_alterar: '1011.02' };
const CAMINHO_003 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Funcionários &gt; 003 - Funcionários / Indicações';
const CAMINHO_1011 = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Cadastros &gt; Funcionários &gt; 1011 - Dados de RH do colaborador';

const LOG = { tabela: 'cad_vend', entidade: 'Colaborador', rotulos: { ...cadastro.ROTULOS, senha: 'Senha', foto_perfil: 'Foto do perfil', xkey_usuario: 'Usuário MaestriaTech' } };
const descricaoLog = (c) => (c ? String(c.apelido || c.nome || '').trim() : '');
const sim = (v) => String(v || '').trim().toUpperCase() === 'S';
const hoje = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

function mensagemPermissao(acao, funcao, caminho = CAMINHO_003) {
	return `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${caminho} &gt; Marcar ${funcao}</small>`;
}
const semPermissao = (res, acao, funcao, caminho) => res.status(403).json({ message: mensagemPermissao(acao, funcao, caminho) });
const soSupervisor = (res, oque) => res.status(403).json({ message: `Somente um supervisor pode ${oque}.` });

const podeVerRh = (req) => helper.verificarPermissao(PERMISSAO.rh_ver, req.userId);
const podeAlterarRh = (req) => helper.verificarPermissao(PERMISSAO.rh_alterar, req.userId);

/** Registro para a resposta: sem senha e, sem a permissão 1011.01, sem os dados de RH (com o aviso para o cadeado). */
function paraResposta(colab, { rh }) {
	if (!colab) return colab;
	const dados = typeof colab.toJSON === 'function' ? colab.toJSON() : { ...colab };
	delete dados.senha;
	if (!rh) {
		cadastro.CAMPOS_RH.forEach((c) => delete dados[c]);
		dados.rh_bloqueado = mensagemPermissao('ver os dados de RH do colaborador', 'Visualizar (1011.01)', CAMINHO_1011);
	}
	return dados;
}

/** Valores de RH no log: só "alterado", nunca o valor (salário, conta, PIX...). */
function ocultarRh(antes, depois) {
	const a = antes ? { ...antes } : null;
	const d = depois ? { ...depois } : null;
	for (const campo of cadastro.CAMPOS_RH) {
		const va = a ? String(a[campo] ?? '') : '';
		const vd = d ? String(d[campo] ?? '') : '';
		const mudou = va !== vd && !((va === '' || va === '0') && (vd === '' || vd === '0'));
		if (a) a[campo] = mudou && a ? '(oculto)' : '';
		if (d) d[campo] = mudou ? 'alterado' : '';
	}
	return [a, d];
}

/** GET /colaborador/filtros */
module.exports.filtros = (req, res) => filtrosColaborador.catalogo(req, res);

module.exports.index = async function (req, res) {
	try {
		const params = { ...req.query, userId: req.userId };
		if (req.query.avancado) {
			try {
				const compilado = compilar(req.query.avancado, filtrosColaborador.campos(), { permitido: await filtrosColaborador.permitido(req) });
				if (compilado.sql) params.avancado_sql = sqlComValores(compilado, (v) => publico.escape(v));
			} catch (erro) {
				if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
				throw erro;
			}
		}
		params.somente_total = req.query.somente_total === '1';
		if (req.query.colunas) {
			const catalogo = filtrosColaborador.colunas();
			params.colunas_extra = colunasGrid.colunasValidas(catalogo, req.query.colunas, await filtrosColaborador.permitido(req))
				.filter((c) => catalogo[c].sql).map((c) => [catalogo[c].sql, `col_${c}`]);
		}
		const colab = await ColaboradoresService.list(params);
		if (params.somente_total) return res.json({ total: colab.total });
		const linhas = (colab.data || []).map((c) => paraResposta(c, { rh: true }));
		const contadores = await acessoContador.contadores(linhas.map((c) => Number(c.codigo)));
		res.json({ ...colab, data: linhas.map((c) => (contadores.has(Number(c.codigo)) ? { ...c, contador: 'S' } : c)) });
	} catch (erro) {
		console.error('Erro ao listar colaboradores:', erro);
		res.status(500).send({ message: 'Erro ao listar os colaboradores.' });
	}
};

module.exports.read = async function (req, res) {
	try {
		const codigo = helper.verificarDecodificarPk(req.params.id);
		const colab = await ColaboradoresService.details({ codigo });
		if (!colab) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const rh = await podeVerRh(req);
		const completo = await cadastro.ler(codigo, { rh });
		const dados = { ...colab, ...completo };
		// Situação da senha e do bloqueio: para supervisores e para o próprio colaborador
		if (req.supervisor === 'S' || String(req.userId) === String(codigo)) dados.situacao_acesso = await acesso.situacao(codigo);
		res.json(paraResposta(dados, { rh }));
	} catch (erro) {
		console.error('Erro ao consultar o colaborador:', erro);
		res.status(500).send({ message: 'Erro ao consultar o colaborador.' });
	}
};

/**
 * Monta e confere a gravação: lista branca de campos, permissões por campo, obrigatórios, apelido/CPF repetidos e
 * vínculos. Devolve { dados } (só o que muda) ou { status, message, erros }.
 */
async function prepararGravacao(req, corpo, antes) {
	const supervisor = req.supervisor === 'S';
	const rhAlterar = await podeAlterarRh(req);
	const dados = {};
	for (const [campo, valor] of Object.entries(corpo || {})) {
		const def = cadastro.CAMPOS[campo];
		if (!def || def.leitura || valor === undefined) continue;
		if (def.rh && !rhAlterar) continue; // sem 1011.02 os dados de RH não são gravados
		const novo = cadastro.normalizar(campo, valor);
		const atual = antes ? antes[campo] : undefined;
		const igual = antes && String(atual ?? '') === String(novo ?? '')
			|| (antes && def.tipo === 'data' && !atual && novo === '0000-00-00')
			|| (antes && def.tipo === 'vinculo' && !Number(atual) && !Number(novo));
		if (!igual) dados[campo] = novo;
	}

	// Na inclusão, data de ativação em branco vale hoje (padrão do desktop)
	if (!antes && dados.data_ativacao === '0000-00-00') delete dados.data_ativacao;
	// Na inclusão, os campos do supervisor só contam quando diferem do padrão do desktop
	const padrao = { acesso: 'N', supervisor: 'N', bloqueado: 'N', gerar_pagamento: 'N', grupo_usuario_id: null };
	const mudouSupervisor = Object.keys(dados).filter((c) => cadastro.CAMPOS[c].supervisor && (antes || String(dados[c] ?? '') !== String(padrao[c] ?? '')));
	if (mudouSupervisor.length && !supervisor) {
		return { status: 403, message: `Somente um supervisor pode alterar: ${mudouSupervisor.map((c) => cadastro.CAMPOS[c].rotulo.toLowerCase()).join(', ')}.` };
	}
	if (dados.data_ativacao !== undefined && !(antes === null && dados.data_ativacao === hoje()) && !await helper.verificarPermissao(PERMISSAO.ativacao, req.userId)) {
		return { status: 403, message: mensagemPermissao('alterar a data de ativação do colaborador', 'Data de ativação (003.07)') };
	}
	if (antes && String(antes.apelido || '').trim().toUpperCase() === 'XKEYSTI') {
		const travados = ['apelido', 'tipo', 'ativo', 'acesso', 'gerar_pagamento', 'bloqueado'].filter((c) => dados[c] !== undefined);
		if (travados.length) return { status: 422, message: 'O usuário MaestriaTech é do suporte do sistema: apelido, tipo, ativo, acesso, gerar crédito e bloqueado não podem ser alterados.', erros: [] };
	}
	// Usuário de integração da API: não entra no sistema (o token é a credencial dele)
	if (antes && antes.integracao === 'S' && dados.acesso === 'S') {
		return { status: 422, message: 'Este é um usuário de integração da API: ele não recebe acesso ao sistema. A integração entra pelo token (Parâmetros > Parâmetros da API).', erros: [] };
	}
	if (antes && dados.supervisor === 'S' && (await acessoContador.lerAgora(antes.codigo)).contador) {
		return { status: 422, message: 'Este colaborador é contador e não pode ser supervisor. Tire antes o acesso do contador em Mais ações.', erros: [] };
	}
	if (antes && String(antes.codigo) === String(req.userId)) {
		if (dados.ativo === 'N' || dados.acesso === 'N' || dados.bloqueado === 'S') {
			return { status: 422, message: 'Você não pode inativar, bloquear nem tirar o acesso do seu próprio usuário.', erros: [] };
		}
	}

	const registro = { ...(antes || {}), ...dados };
	const erros = cadastro.obrigatorios(registro);
	// Usuário do ProJuris: só números (código do usuário no ProJuris)
	if (corpo && corpo.projuris_id !== undefined) {
		const pj = projuris.validar(corpo.projuris_id, 'texto');
		if (pj.problema) erros.push(`${pj.problema}.`);
	}
	if (dados.apelido !== undefined && String(dados.apelido).trim().toLowerCase() !== String(antes ? antes.apelido : '').trim().toLowerCase()) {
		const outro = await cadastro.apelidoEmUso(dados.apelido, antes ? antes.codigo : 0);
		if (outro) erros.push(`Apelido (usuário): "${dados.apelido}" já é usado pelo colaborador ${outro.codigo} - ${String(outro.nome).trim()}. O apelido é o nome de entrada no sistema e não pode se repetir.`);
	}
	if (dados.cpf !== undefined && cadastro.digitos(dados.cpf) !== cadastro.digitos(antes ? antes.cpf : '')) {
		const outro = await cadastro.documentoEmUso(dados.cpf, antes ? antes.codigo : 0);
		if (outro) erros.push(`CPF / CNPJ: já cadastrado no colaborador ${outro.codigo} - ${String(outro.nome).trim()}.`);
	}
	erros.push(...await cadastro.vinculosInvalidos(dados));
	if (dados.estado) dados.estado = String(dados.estado).toUpperCase();
	if (erros.length) return { status: 422, message: `Revise os campos: ${erros.join(' ')}`, erros };
	return { dados };
}

/** Permissões enviadas junto com o cadastro (formato antigo): só supervisor, com o log de permissões. */
async function gravarPermissoesAntigas(req, codigo, lista) {
	const atuais = (await Permissoes.findAll({ where: { colaborador: codigo } })).map((p) => p.operacoes);
	const novas = [...new Set(lista.map(String))];
	const data = new Date();
	for (const p of atuais.filter((x) => !novas.includes(x))) {
		await Permissoes.destroy({ where: { colaborador: codigo, operacoes: p } });
		await PermissoesLog.create({ vendedor: codigo, alterado_pelo_vendedor: req.userId, opcoes: p, opcoes_excluida: p, opcoes_incluida: null, data });
	}
	for (const p of novas.filter((x) => !atuais.includes(x))) {
		await Permissoes.create({ colaborador: codigo, operacoes: p });
		await PermissoesLog.create({ vendedor: codigo, alterado_pelo_vendedor: req.userId, opcoes: '', opcoes_excluida: null, opcoes_incluida: p, data });
	}
}

/*
 * Usuário Xkey do colaborador novo (corpo.xkey_usuario_id): obrigatório com "Acesso ao sistema" (o login é pelo e-mail e
 * senha da Xkey), opcional sem ele. Sem a coluna na base ou sem o CNPJ da empresa no login (banco único), o vínculo
 * fica para depois (Mais ações > Usuário Xkey). Devolve { usuario } (ou {} sem vínculo) ou { status, message, erros }.
 */
async function usuarioXkeyDoNovo(req, corpo, dados) {
	const id = colaboradorXkey.idInformado(corpo.xkey_usuario_id);
	if (id === null) return { status: 422, message: 'Revise os campos: Usuário MaestriaTech: escolha um usuário da lista.', erros: ['Usuário MaestriaTech: escolha um usuário da lista.'] };
	const cnpj = req.empresa && req.empresa.cnpj;
	if (!cnpj || !(await colaboradorXkey.disponivel())) {
		return id ? { status: 409, message: cnpj ? colaboradorXkey.MSG_SEM_COLUNA : colaboradorXkey.MSG_SEM_CNPJ } : {};
	}
	if (!id) {
		if (dados.acesso !== 'S') return {};
		const msg = 'Usuário MaestriaTech: obrigatório para colaborador com acesso ao sistema (ele entra com o e-mail e a senha da conta MaestriaTech). Se ele não aparece na lista, cadastre-o na MaestriaTech ligado a esta empresa.';
		return { status: 422, message: `Revise os campos: ${msg}`, erros: [msg] };
	}
	try {
		return { usuario: await colaboradorXkey.conferir(cnpj, id) };
	} catch (erro) {
		if (erro.status) return { status: erro.status, message: erro.message, erros: erro.erros || [] };
		throw erro;
	}
}

module.exports.create = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.novo, req.userId)) return semPermissao(res, 'cadastrar colaboradores', 'Novo (003.02)');
	try {
		const corpo = req.body || {};
		if (Array.isArray(corpo.permissoes) && corpo.permissoes.length && req.supervisor !== 'S') return soSupervisor(res, 'definir as permissões de um colaborador');
		const preparo = await prepararGravacao(req, corpo, null);
		if (!preparo.dados) return res.status(preparo.status).json({ message: preparo.message, erros: preparo.erros });
		const xkey = await usuarioXkeyDoNovo(req, corpo, preparo.dados);
		if (xkey.status) return res.status(xkey.status).json({ message: xkey.message, erros: xkey.erros });

		const { expiraSenha } = await acesso.parametros();
		const base = new Date(`${hoje()}T12:00:00`);
		base.setDate(base.getDate() - expiraSenha);
		const extras = {
			DATA_CADASTRO: hoje(), SENHA: senhas.senhaInicial(), ULT_SENHA: base.toISOString().slice(0, 10), OBSERVACOES: '',
		};
		const dados = { tipo: 'V', ativo: 'S', comissionado: 'S', cod_pais_ibge: '1058', data_ativacao: hoje(), ...preparo.dados };
		if (dados.observacoes !== undefined) delete extras.OBSERVACOES;
		if (xkey.usuario) extras.XKEY_USUARIO_ID = xkey.usuario.id;
		let codigo;
		try {
			codigo = await cadastro.inserir(dados, extras);
		} catch (erro) {
			// Outro cadastro vinculou o mesmo usuário da Xkey entre a conferência e a gravação (índice único)
			if (xkey.usuario && colaboradorXkey.duplicado(erro)) return res.status(409).json({ message: 'Este usuário da MaestriaTech já está vinculado a outro colaborador.' });
			throw erro;
		}
		// Código de barras do colaborador: o código com 13 dígitos, como o desktop preenche
		await publico.query("UPDATE cad_vend SET COD_BARRAS = LPAD(CODIGO, 13, '0') WHERE CODIGO = :codigo AND COALESCE(COD_BARRAS, '') = ''", { replacements: { codigo } });
		if (Array.isArray(corpo.permissoes) && corpo.permissoes.length) await gravarPermissoesAntigas(req, codigo, corpo.permissoes);

		const depois = await cadastro.ler(codigo, { rh: true });
		const [, depoisLog] = ocultarRh(null, depois);
		if (xkey.usuario) depoisLog.xkey_usuario = colaboradorXkey.descricao(xkey.usuario);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'I', depois: depoisLog, descricao: descricaoLog(depois) });
		res.json(paraResposta({ ...depois, codigo }, { rh: await podeVerRh(req) }));
	} catch (erro) {
		console.error('Erro ao cadastrar o colaborador:', erro);
		res.status(500).send({ message: 'Erro ao cadastrar o colaborador.' });
	}
};

module.exports.update = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.alterar, req.userId)) return semPermissao(res, 'alterar colaboradores', 'Alterar (003.03)');
	const id = req.params.id;
	try {
		const codigo = Number(helper.verificarDecodificarPk(id)) || 0;
		const antes = await cadastro.ler(codigo, { rh: true });
		if (!antes) return res.status(404).json({ message: `Colaborador ${id} não encontrado.` });
		const corpo = req.body || {};
		if (corpo.permissoes !== undefined && req.supervisor !== 'S') return soSupervisor(res, 'alterar as permissões de um colaborador');

		const preparo = await prepararGravacao(req, corpo, antes);
		if (!preparo.dados) return res.status(preparo.status).json({ message: preparo.message, erros: preparo.erros });
		await cadastro.atualizar(codigo, preparo.dados);
		if (Array.isArray(corpo.permissoes)) await gravarPermissoesAntigas(req, codigo, corpo.permissoes);

		const depois = await cadastro.ler(codigo, { rh: true });
		const [antesLog, depoisLog] = ocultarRh(antes, depois);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: antesLog, depois: depoisLog, descricao: descricaoLog(depois) });
		res.send({ message: `Colaborador ${id} atualizado.`, data: paraResposta(depois, { rh: await podeVerRh(req) }) });
	} catch (erro) {
		console.error('Erro ao alterar o colaborador:', erro);
		res.status(500).send({ message: `Erro na atualização do colaborador ${id}.` });
	}
};

/*
 * PUT /colaborador/perfil — o próprio colaborador (Meu perfil) altera só a foto e os dados pessoais de contato e
 * endereço. Nome, documentos, tipo, situação e acesso ficam com quem tem 003.03 / supervisor.
 */
const CAMPOS_PERFIL = ['telefone', 'celular', 'email', 'cep', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'cod_cidade_ibge', 'data_nasc'];
module.exports.perfil = async function (req, res) {
	try {
		const codigo = Number(req.userId) || 0;
		const antes = await cadastro.ler(codigo);
		if (!antes) return res.status(404).json({ message: 'Usuário não encontrado.' });
		const corpo = req.body || {};
		const dados = {};
		for (const campo of CAMPOS_PERFIL) {
			if (corpo[campo] === undefined) continue;
			const novo = cadastro.normalizar(campo, corpo[campo]);
			if (String(novo ?? '') !== String(antes[campo] ?? '') && !(cadastro.CAMPOS[campo].tipo === 'data' && !antes[campo] && novo === '0000-00-00')) dados[campo] = novo;
		}
		const erros = [];
		if (dados.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(dados.email)) erros.push('E-mail: endereço inválido.');
		if (dados.telefone !== undefined && ![10, 11].includes(cadastro.digitos(dados.telefone).length)) erros.push('Telefone: informe DDD e número.');
		if (dados.cep !== undefined && cadastro.digitos(dados.cep).length !== 8) erros.push('CEP: informe os 8 dígitos.');
		// Foto: o front grava o arquivo (pasta da empresa) e manda só o nome dele (o campo do banco tem 50 caracteres)
		let foto;
		if (corpo.foto_perfil !== undefined) {
			foto = corpo.foto_perfil === null || corpo.foto_perfil === '' ? null : String(corpo.foto_perfil);
			if (foto !== null && !/^[A-Za-z0-9_-]{1,40}\.(jpg|jpeg|png|webp)$/.test(foto)) erros.push('Foto: arquivo inválido.');
		}
		if (erros.length) return res.status(422).json({ message: `Revise os campos: ${erros.join(' ')}`, erros });

		if (Object.keys(dados).length) await cadastro.atualizar(codigo, dados);
		if (foto !== undefined && foto !== antes.foto_perfil) {
			await publico.query('UPDATE cad_vend SET FOTO_PERFIL = :foto WHERE CODIGO = :codigo', { replacements: { foto, codigo } });
		}
		const depois = await cadastro.ler(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes, depois, descricao: `${descricaoLog(depois)} (meu perfil)` });
		res.json({ message: 'Perfil atualizado.', data: paraResposta(depois, { rh: false }) });
	} catch (erro) {
		console.error('Erro ao atualizar o perfil:', erro);
		res.status(500).json({ message: 'Erro ao atualizar o perfil.' });
	}
};

// Movimentos e cadastros que usam o colaborador: com algum deles a exclusão é recusada (o caminho é inativar).
// O SAX desktop apaga vend_nf e comis_pgto ao excluir; o SAX Web não apaga movimento: eles também impedem.
const USOS = () => {
	const P = bancoEmpresa.banco('principal');
	const F = bancoEmpresa.banco('financeiro');
	return [
		{ nome: 'cliente(s) na carteira', sql: 'SELECT COUNT(*) qtd FROM cad_clie WHERE VENDEDOR = :codigo' },
		{ nome: 'pedido(s) de compra como comprador', sql: `SELECT COUNT(*) qtd FROM ${P}.cad_comp WHERE COMPRADOR = :codigo` },
		{ nome: 'nota(s) fiscal(is)', sql: `SELECT COUNT(*) qtd FROM ${P}.cad_nf WHERE VEND1 = :codigo` },
		{ nome: 'orçamento(s)/pedido(s) de venda', sql: `SELECT COUNT(*) qtd FROM ${P}.cad_orca WHERE VENDEDOR = :codigo OR LIG_ID_USUARIO = :codigo OR USUARIO_CAPTADOR_ID = :codigo OR USUARIO_OPERADOR_ID = :codigo` },
		{ nome: 'comissão(ões) em notas', sql: `SELECT COUNT(*) qtd FROM ${P}.vend_nf WHERE VENDEDOR = :codigo` },
		{ nome: 'comissão(ões) em orçamentos', sql: `SELECT COUNT(*) qtd FROM ${P}.vend_orca WHERE VENDEDOR = :codigo` },
		{ nome: 'pagamento(s) de comissão', sql: `SELECT COUNT(*) qtd FROM ${P}.comis_pgto WHERE VEND = :codigo` },
		{ nome: 'conta(s) de comissão', sql: `SELECT COUNT(*) qtd FROM ${F}.contas_comis WHERE VEND = :codigo` },
		{ nome: 'movimento(s) de caixa', sql: `SELECT COUNT(*) qtd FROM ${F}.mov_caixa WHERE COD_VEND = :codigo` },
		{ nome: 'lançamento(s) de conta corrente', sql: `SELECT COUNT(*) qtd FROM ${P}.lancamento_conta_corrente WHERE USUARIO_VENDEDOR_ID = :codigo` },
		{ nome: 'contrato(s)', sql: `SELECT COUNT(*) qtd FROM ${P}.contratos WHERE VENDEDOR = :codigo` },
		{ nome: 'meta(s) de venda', sql: `SELECT COUNT(*) qtd FROM ${P}.metas_vendedor WHERE LIG_ID_VENDEDOR = :codigo` },
	];
};

// Configurações do colaborador apagadas junto (o desktop também apaga ao excluir)
const CONFIGURACOES = () => {
	const P = bancoEmpresa.banco('principal');
	const F = bancoEmpresa.banco('financeiro');
	return [
		`DELETE FROM ${P}.permissoes WHERE VENDEDOR = :codigo`,
		`DELETE FROM ${F}.conta_vendedor WHERE VENDEDOR = :codigo`,
		'DELETE FROM hierar_vend WHERE VENDEDOR = :codigo',
		'DELETE FROM assoc_vend WHERE VENDEDOR = :codigo OR ASSOCIADO = :codigo',
		'DELETE FROM tabprecos_vendedor WHERE VENDEDOR = :codigo',
		'DELETE FROM setores_vendedor WHERE VENDEDOR = :codigo',
		`DELETE FROM ${P}.transacoes_vendedor WHERE VENDEDOR = :codigo`,
		`DELETE FROM ${P}.usuario_filial WHERE LIG_ID_USUARIO = :codigo`,
		'DELETE FROM configuracao_grid_usuario WHERE LIG_ID_USUARIO = :codigo',
		'DELETE FROM fornecedor_colaborador WHERE COLABORADOR_ID = :codigo',
	];
};

module.exports.delete = async function (req, res) {
	if (!await helper.verificarPermissao(PERMISSAO.excluir, req.userId)) return semPermissao(res, 'excluir colaboradores', 'Excluir (003.04)');
	const codigos = [...new Set(String(req.params.id).split(',').map((v) => Number(helper.verificarDecodificarPk(v)) || 0).filter(Boolean))];
	try {
		const registros = [];
		for (const codigo of codigos) {
			const c = await cadastro.ler(codigo, { rh: true });
			if (c) registros.push(c);
		}
		if (!registros.length) return res.status(404).json({ message: `Colaborador(es) ${req.params.id} não encontrado(s).` });

		const bloqueados = [];
		for (const c of registros) {
			const nome = `${c.codigo} - ${descricaoLog(c)}`;
			if (String(c.apelido || '').trim().toUpperCase() === 'XKEYSTI') { bloqueados.push(`${nome}: usuário do suporte do sistema`); continue; }
			if (String(c.codigo) === String(req.userId)) { bloqueados.push(`${nome}: é o seu próprio usuário`); continue; }
			const usos = await emUso(USOS(), { codigo: Number(c.codigo) });
			if (usos.length) bloqueados.push(`${nome}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			const nenhum = registros.length > 1 ? ' Nenhum dos selecionados foi excluído.' : '';
			return res.status(409).json({ message: `Colaborador em uso não pode ser excluído; inative o cadastro.${nenhum} ${bloqueados.join('; ')}`, bloqueados });
		}

		for (const c of registros) {
			try {
				await publico.transaction(async (transaction) => {
					for (const sql of CONFIGURACOES()) {
						// Tabela que não existe na base do cliente é ignorada (o SAVEPOINT mantém a transação válida)
						await publico.query('SAVEPOINT cfg', { transaction });
						try {
							await publico.query(sql, { replacements: { codigo: Number(c.codigo) }, transaction });
						} catch (erro) {
							const cod = erro && erro.original ? erro.original.code : '';
							if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR', 'ER_BAD_DB_ERROR'].includes(cod)) throw erro;
							await publico.query('ROLLBACK TO SAVEPOINT cfg', { transaction });
						}
					}
					await publico.query('DELETE FROM cad_vend WHERE CODIGO = :codigo', { replacements: { codigo: Number(c.codigo) }, transaction });
				});
			} catch (erro) {
				const tabela = referenciaBloqueada(erro);
				if (tabela) return res.status(409).json({ message: `O colaborador ${c.codigo} - ${descricaoLog(c)} não pode ser excluído porque ainda é usado na tabela ${tabela} do MaestriaTech desktop; inative o cadastro.` });
				throw erro;
			}
			const [antesLog] = ocultarRh(c, null);
			await auditoria.registrar(req, { ...LOG, registroId: c.codigo, acao: 'E', antes: antesLog, descricao: descricaoLog(c) });
		}
		res.json({ message: `${registros.length} colaborador(es) removido(s).` });
	} catch (erro) {
		console.error('Erro ao excluir colaborador:', erro);
		res.status(500).send({ message: 'Erro na remoção do(s) colaborador(es).' });
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.CAMINHO_003 = CAMINHO_003;
module.exports.mensagemPermissao = mensagemPermissao;
module.exports.paraResposta = paraResposta;
