const { QueryTypes } = require('sequelize');
const EmpresaService = require('../../services/parametro/empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const parametrosCliente = require('../../utils/parametros_cliente');
const { compilar, sqlComValores, ErroFiltro } = require('../../utils/filtro_avancado');
const colunasGrid = require('../../utils/colunas_grid');
const filtrosEmpresa = require('./empresa_filtros');
const database = require('../../databases/sq_principal');

/*
 * Parâmetros > Empresas (tabela principal.empresas do SAX desktop).
 *
 *   GET    /empresa                    lista no formato antigo (selects de empresa de ~70 telas, PDFs e aplicativo)
 *   GET    /empresa/:id                empresa no formato antigo (com parametro_campos, setor_padrao_pedido e setores_empresa); 404 se não liberada
 *   GET    /empresa/lista              listagem da tela (filtros, filtro avançado, colunas, somente_total)
 *   GET    /empresa/filtros            catálogo do filtro avançado
 *   GET    /empresa/:id/cadastro       dados do formulário (lista branca; senhas só *_configurado)
 *   GET    /empresa/:id/resumo         prévia da listagem
 *   PUT    /empresa/:id                grava (315.03; CNPJ não muda — só o suporte; situação só supervisor)
 *   DELETE /empresa/:id[,id]           exclui (315.04; em uso → 409, nenhuma é excluída)
 *   POST   /empresa                    bloqueado: a criação de empresa é feita pelo suporte (SAX desktop)
 *   POST   /empresa/:id/email_teste    { conta: orcamento|nfe, para, campos da tela } e-mail de teste da conta (315.03); a senha
 *                                      em branco usa a gravada
 *
 * Quem vê: empresas liberadas em Colaboradores > Liberação de filial (supervisor e acesso restrito veem todas) e,
 * com token de API restrito, só as do token. Segredos (senhas, tokens, chaves) nunca saem nas respostas nem no log.
 */

const consultar = (sql, replacements) => database.query(sql, { replacements, type: QueryTypes.SELECT });
const P = () => bancoEmpresa.prefixo();

const PERMISSAO = { consultar: '315.01', novo: '315.02', alterar: '315.03', excluir: '315.04', relatorios: '315.05' };
const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; Aba Venda e Faturamento &gt; Supervisor &gt; 315 - Cadastro/parâmetros de empresas';
const avisoPermissao = (acao, funcao) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; Marcar ${funcao}</small>`;
const semPermissao = (res, acao, funcao) => res.status(403).json({ message: avisoPermissao(acao, funcao) });
const NAO_LIBERADA = 'Empresa não encontrada ou não liberada para você (Cadastros > Colaboradores > Liberação de filial).';

// Auditoria: rótulos iguais aos da tela; senhas aparecem só como "alterada"
const LOG = { tabela: 'empresas', entidade: 'Empresa', rotulos: EmpresaService.ROTULOS };
const descricaoLog = (e) => (e ? String(e.nome_fantasia || e.razao_social || '').trim() : '');
function paraLog(cadastro) {
	if (!cadastro) return null;
	const dados = {};
	for (const campo of Object.keys(EmpresaService.CADASTRO)) dados[campo] = cadastro[campo];
	return dados;
}

// Tipo da imagem pelos primeiros bytes (o banco não guarda o formato)
function tipoImagem(buffer) {
	const hex = buffer.subarray(0, 4).toString('hex').toUpperCase();
	if (hex.startsWith('FFD8')) return 'image/jpeg';
	if (hex.startsWith('89504E47')) return 'image/png';
	if (hex.startsWith('47494638')) return 'image/gif';
	if (hex.startsWith('424D')) return 'image/bmp';
	return null;
}

/*
 * Lista branca do formato antigo: os atributos do model, sem as senhas, com *_configurado no lugar delas.
 * (O model já não devolve senhas no toJSON; esta lista garante que nada novo vaze se o model crescer.)
 */
const SEGREDOS = ['senha_email_finan', 'correio_senha'];
function semSegredos(empresa) {
	if (!empresa || typeof empresa !== 'object') return empresa;
	const dados = typeof empresa.get === 'function' ? empresa.get({ plain: true }) : { ...empresa };
	const permitidos = Object.keys(require('../../models/parametro/empresa').rawAttributes).filter((c) => !SEGREDOS.includes(c));
	const saida = {};
	for (const campo of [...permitidos, 'parametro_campos', 'usuario_filial', 'setor_padrao_pedido', 'setores_empresa']) if (dados[campo] !== undefined) saida[campo] = dados[campo];
	// (sem "senha" no nome: o filtro de credenciais das respostas removeria a chave)
	saida.email_finan_acesso_configurado = !!String(dados.senha_email_finan || '').trim();
	saida.correio_acesso_configurado = !!String(dados.correio_senha || '').trim();
	return saida;
}

const codigoDe = (v) => Number(helper.verificarDecodificarPk(v)) || 0;

/* ------------------------------------------------------------------ logo */

/** GET /empresa/:id/logo[?tipo=logomarca|logonfe] — logo em base64 (sem tipo: LOGOMARCA ou, na falta, LOGONFE). */
module.exports.logo = async function (req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		const linhas = await consultar('SELECT LOGOMARCA, LOGONFE FROM empresas WHERE FILIAL = :codigo LIMIT 1', { codigo })
			.catch((erro) => {
				if (erro && erro.parent && erro.parent.errno === 1054) {
					return consultar('SELECT LOGOMARCA FROM empresas WHERE FILIAL = :codigo LIMIT 1', { codigo });
				}
				throw erro;
			});
		const linha = linhas[0];
		const tipo = String(req.query.tipo || '').toLowerCase();
		const candidatas = !linha ? [] : tipo === 'logomarca' ? [linha.LOGOMARCA] : tipo === 'logonfe' ? [linha.LOGONFE] : [linha.LOGOMARCA, linha.LOGONFE];
		const imagem = candidatas.find((b) => b && b.length > 0 && tipoImagem(Buffer.from(b)));
		if (!imagem) return res.status(204).send();
		const buffer = Buffer.from(imagem);
		res.json({ mime: tipoImagem(buffer), base64: buffer.toString('base64') });
	} catch (erro) {
		res.status(500).send({ erro: erro.message });
	}
};

/* ------------------------------------------------------------------ formato antigo */

module.exports.index = async function (req, res) {
	try {
		const params = { ...req.query };
		const empresas = await EmpresaService.list(params, req);
		res.json({ total: empresas.total, data: empresas.map((e) => { const d = semSegredos(e); d.codigo = helper.verificarCodificarPk(d.codigo); return d; }) });
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao consultar as empresas.' });
	}
};

module.exports.read = async function (req, res) {
	try {
		const empresa = await EmpresaService.details({ codigo: codigoDe(req.params.id) }, req);
		if (!empresa) return res.status(404).json({ message: NAO_LIBERADA });
		const dados = semSegredos(empresa);
		dados.codigo = helper.verificarCodificarPk(dados.codigo);
		res.json(dados);
	} catch (erro) {
		console.log(erro);
		res.status(500).json({ message: 'Erro ao consultar a empresa.' });
	}
};

/* ------------------------------------------------------------------ listagem da tela */

const ORDENACOES = {
	nome: "COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.RAZAO_SOCIAL)", razao_social: 'e.RAZAO_SOCIAL', codigo: 'e.FILIAL',
	cnpj: 'e.CNPJ', cidade: 'e.CIDADE', regime: 'e.REGIME_TRIBUT', situacao: 'e.SITUACAO',
};

async function condicoesLista(req) {
	const q = req.query;
	const cond = [];
	const repl = {};
	const permitidos = await EmpresaService.codigosPermitidos(req);
	if (permitidos !== null) cond.push(permitidos.length ? `e.FILIAL IN (${permitidos.map(Number).join(',')})` : '1 = 0');

	const texto = String(q.texto || '').trim();
	if (texto) {
		const partes = [];
		texto.split(/\s+/).slice(0, 6).forEach((t, i) => {
			repl[`t${i}`] = `%${t}%`;
			const d = t.replace(/\D/g, '');
			const extra = [];
			if (d.length >= 3) { repl[`d${i}`] = `%${d}%`; extra.push(`REPLACE(REPLACE(REPLACE(e.CNPJ, '.', ''), '/', ''), '-', '') LIKE :d${i}`); }
			if (/^\d+$/.test(t)) { repl[`c${i}`] = Number(t); extra.push(`e.FILIAL = :c${i}`); }
			partes.push(`(e.RAZAO_SOCIAL LIKE :t${i} OR e.NOME_FANTASIA LIKE :t${i} OR e.NOME_REDUZ LIKE :t${i} OR e.CIDADE LIKE :t${i}${extra.length ? ' OR ' + extra.join(' OR ') : ''})`);
		});
		cond.push(partes.join(' AND '));
	}
	if (q.situacao === 'A') cond.push("e.SITUACAO = 'A' AND COALESCE(e.ATIVO, 'S') <> 'N'");
	if (q.situacao === 'I') cond.push("(e.SITUACAO = 'I' OR e.ATIVO = 'N')");
	if (/^[A-Z]{2}$/.test(String(q.estado || ''))) { cond.push('e.ESTADO = :estado'); repl.estado = q.estado; }
	if (String(q.cidade || '').trim()) { cond.push('e.CIDADE LIKE :cidade'); repl.cidade = `%${String(q.cidade).trim()}%`; }
	if (['S', 'SE', 'N'].includes(q.regime)) { cond.push('e.REGIME_TRIBUT = :regime'); repl.regime = q.regime; }
	if (q.avancado) {
		const compilado = compilar(q.avancado, filtrosEmpresa.campos(), { permitido: await filtrosEmpresa.permitido(req) });
		if (compilado.sql) cond.push(sqlComValores(compilado, (v) => database.escape(v)));
	}
	return { where: cond.length ? `WHERE ${cond.map((c) => `(${c})`).join(' AND ')}` : '', repl };
}

/** GET /empresa/lista — listagem da tela de cadastro (não muda o formato de GET /empresa). */
module.exports.lista = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar empresas', 'Consultar (315.01)');
		let condicao;
		try {
			condicao = await condicoesLista(req);
		} catch (erro) {
			if (erro instanceof ErroFiltro) return res.status(422).json({ message: erro.message, erros: [erro.message] });
			throw erro;
		}
		const [{ total }] = await consultar(`SELECT COUNT(*) total FROM empresas e ${condicao.where}`, condicao.repl);
		if (req.query.somente_total === '1') return res.json({ total: Number(total) });

		const catalogo = filtrosEmpresa.colunas();
		const escolhidas = req.query.colunas ? colunasGrid.colunasValidas(catalogo, req.query.colunas) : [];
		let ordem = 'nome';
		let direcao = 'ASC';
		try {
			const pedida = JSON.parse(req.query.ordem || '[]')[0];
			if (pedida && (ORDENACOES[pedida.campo] || colunasGrid.ordemDa(catalogo, escolhidas, pedida.campo))) ordem = pedida.campo;
			if (pedida && String(pedida.ordem).toLowerCase() === 'desc') direcao = 'DESC';
		} catch (e) { /* ordem inválida: usa a padrão */ }
		const expressaoOrdem = ORDENACOES[ordem] || colunasGrid.ordemDa(catalogo, escolhidas, ordem);
		const limit = req.query.limit === undefined ? 100 : parseInt(req.query.limit, 10);
		const pagina = limit > 0 ? ` LIMIT ${Math.min(limit, 1000)} OFFSET ${Math.max(parseInt(req.query.offset, 10) || 0, 0)}` : '';
		const login = await parametrosCliente.empresaDoLogin().catch(() => null);

		const linhas = await consultar(`SELECT e.FILIAL codigo, TRIM(e.RAZAO_SOCIAL) razao_social, TRIM(e.NOME_FANTASIA) nome_fantasia, TRIM(e.NOME_REDUZ) nome_reduz,
				TRIM(e.CNPJ) cnpj, TRIM(e.INSCRICAO) inscricao, TRIM(e.CIDADE) cidade, TRIM(e.ESTADO) estado, TRIM(e.TELEFONE) telefone, TRIM(e.EMAIL) email,
				IF(e.SITUACAO = 'A' AND COALESCE(e.ATIVO, 'S') <> 'N', 'A', 'I') situacao, e.REGIME_TRIBUT regime, e.ATIV_EMPR atividade,
				IF(e.DATA_VENCIMENTO_CERTIFICADO > '1900-01-01', DATE_FORMAT(e.DATA_VENCIMENTO_CERTIFICADO, '%Y-%m-%d'), NULL) vencimento_certificado
				${colunasGrid.selectExtra(catalogo, escolhidas)}
			FROM empresas e ${condicao.where} ORDER BY ${expressaoOrdem} ${direcao}, e.FILIAL${pagina}`, condicao.repl);
		res.json({
			total: Number(total),
			data: linhas.map((l) => ({
				...l, codigo: helper.verificarCodificarPk(l.codigo), empresa_login: !!(login && Number(login.filial) === Number(l.codigo)),
				regime_texto: filtrosEmpresa.REGIMES[l.regime] || '', atividade_texto: filtrosEmpresa.ATIVIDADES[l.atividade] || '',
			})),
		});
	} catch (erro) {
		console.error('Listagem de empresas:', erro);
		res.status(500).json({ message: 'Erro ao consultar as empresas.' });
	}
};

/** GET /empresa/filtros */
module.exports.filtros = (req, res) => filtrosEmpresa.catalogo(req, res);

/* ------------------------------------------------------------------ cadastro */

/** GET /empresa/:id/cadastro — dados do formulário. */
module.exports.cadastro = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar empresas', 'Consultar (315.01)');
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const dados = await EmpresaService.cadastro(codigo);
		if (!dados) return res.status(404).json({ message: NAO_LIBERADA });
		const login = await parametrosCliente.empresaDoLogin().catch(() => null);
		res.json({ ...dados, codigo: helper.verificarCodificarPk(dados.codigo), empresa_login: !!(login && Number(login.filial) === Number(codigo)), supervisor: req.supervisor === 'S' });
	} catch (erro) {
		console.error('Cadastro da empresa:', erro);
		res.status(500).json({ message: 'Erro ao carregar a empresa.' });
	}
};

// Logos: até 1 MB, só JPEG, PNG, GIF ou BMP (o desktop lê esses formatos)
const LIMITE_LOGO = 1024 * 1024;
function lerLogos(corpo, problemas) {
	for (const logo of ['logomarca', 'logonfe']) {
		const valor = corpo[logo];
		delete corpo[`_${logo}_buffer`];
		if (!valor || typeof valor !== 'string') continue;
		const base64 = valor.replace(/^data:[^;]+;base64,/, '');
		const buffer = Buffer.from(base64, 'base64');
		if (!buffer.length || !tipoImagem(buffer)) { problemas.push(`${EmpresaService.ROTULOS[logo]}: use uma imagem JPG, PNG, GIF ou BMP`); continue; }
		if (buffer.length > LIMITE_LOGO) { problemas.push(`${EmpresaService.ROTULOS[logo]}: a imagem pode ter até 1 MB`); continue; }
		corpo[`_${logo}_buffer`] = buffer;
	}
}

module.exports.create = async function (req, res) {
	res.status(403).json({
		codigo: 'criacao_bloqueada',
		message: 'A criação de empresas ainda não é feita pelo MaestriaTech: ela envolve o certificado digital, as séries, as transações e a liberação do CNPJ no login. Peça ao suporte da MaestriaTech ou cadastre pelo MaestriaTech desktop.',
	});
};

module.exports.update = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'alterar empresas', 'Alterar (315.03)');
	try {
		const codigo = codigoDe(req.params.id || (req.body && req.body.codigo));
		if (!codigo || !(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const corpo = { ...(req.body || {}) };
		const problemasLogo = [];
		lerLogos(corpo, problemasLogo);
		if (problemasLogo.length) return res.status(422).json({ message: problemasLogo.join('; '), erros: problemasLogo });

		const antes = await EmpresaService.cadastro(codigo);
		if (!antes) return res.status(404).json({ message: NAO_LIBERADA });
		let resultado;
		try {
			resultado = await EmpresaService.atualizar(codigo, corpo, { supervisor: req.supervisor === 'S' });
		} catch (erro) {
			if (erro.supervisor) {
				return res.status(403).json({
					message: 'Só um supervisor pode ativar ou inativar a empresa: uma empresa inativa deixa de aparecer nas telas e no login do MaestriaTech. Peça a um supervisor para fazer a alteração.',
				});
			}
			if (erro instanceof EmpresaService.ErroValidacao) return res.status(422).json({ message: erro.message, erros: erro.problemas });
			throw erro;
		}
		const depois = await EmpresaService.cadastro(codigo);
		const logAntes = paraLog(antes);
		const logDepois = paraLog(depois);
		// Senhas e logos: só o fato de terem mudado
		for (const s of resultado.senhas) { logAntes[s] = antes[EmpresaService.SENHA_CONFIGURADA[s]] ? 'anterior' : ''; logDepois[s] = 'alterada'; }
		for (const logo of ['logomarca', 'logonfe']) {
			if (corpo[`_${logo}_buffer`] || corpo[`${logo}_remover`] === true) { logAntes[logo] = antes[`${logo}_configurada`] ? 'anterior' : ''; logDepois[logo] = corpo[`${logo}_remover`] === true ? '' : 'nova imagem'; }
		}
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: logAntes, depois: logDepois, descricao: descricaoLog(depois) });
		res.json({ ...depois, codigo: helper.verificarCodificarPk(depois.codigo), troca_cnpj: resultado.trocaCnpj, troca_situacao: resultado.trocaSituacao });
	} catch (erro) {
		console.error('Gravar empresa:', erro);
		res.status(500).json({ message: 'Erro ao gravar a empresa.' });
	}
};

module.exports.delete = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO.excluir, req.userId))) return semPermissao(res, 'excluir empresas', 'Excluir (315.04)');
	try {
		const codigos = [...new Set(String(req.params.id).split(',').map(codigoDe).filter(Boolean))];
		const empresas = [];
		for (const codigo of codigos) {
			if (!(await EmpresaService.liberada(req, codigo))) continue;
			const e = await EmpresaService.cadastro(codigo);
			if (e) empresas.push(e);
		}
		if (!empresas.length) return res.status(404).json({ message: NAO_LIBERADA });

		// Empresa com movimento, configuração ou integração não é excluída (nem em cascata): o caminho é inativar.
		// Se alguma das selecionadas estiver em uso, nenhuma é excluída.
		const bloqueados = [];
		for (const e of empresas) {
			const usos = await EmpresaService.usos(Number(e.codigo));
			if (usos.length) bloqueados.push(`${e.codigo} - ${descricaoLog(e)}: ${usos.join(', ')}`);
		}
		if (bloqueados.length) {
			const nenhuma = empresas.length > 1 ? ' Nenhuma das selecionadas foi excluída.' : '';
			return res.status(409).json({ message: `Empresa em uso não pode ser excluída; peça a um supervisor para inativá-la.${nenhuma} ${bloqueados.join('; ')}`, bloqueados });
		}
		await EmpresaService.excluir(empresas.map((e) => Number(e.codigo)));
		for (const antes of empresas) await auditoria.registrar(req, { ...LOG, registroId: antes.codigo, acao: 'E', antes: paraLog(antes), descricao: descricaoLog(antes) });
		res.json({ message: `${empresas.length} empresa(s) removida(s).` });
	} catch (erro) {
		const original = erro && erro.original;
		if (original && ['ER_ROW_IS_REFERENCED_2', 'ER_ROW_IS_REFERENCED'].includes(original.code)) {
			return res.status(409).json({ message: 'A empresa ainda é usada em outra tabela do MaestriaTech desktop e não pode ser excluída; peça a um supervisor para inativá-la.' });
		}
		console.error('Excluir empresa:', erro);
		res.status(500).json({ message: 'Erro ao excluir a empresa.' });
	}
};

/* ------------------------------------------------------------------ prévia e Mais ações */

const PERM_RECEBER = '102.01';
const PERM_PAGAR = { codigo: '115.01', caminho: 'Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)' };
const PERM_FATURAMENTO = { codigo: '033.01', caminho: 'Aba Venda e Faturamento &gt; Faturamento &gt; 033 - Gerenciador de faturamentos &gt; Marcar Consultar (033.01)' };
const avisoOutra = (acao, caminho) => `Você não tem permissão para ${acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ${caminho}</small>`;

/** Integrações ativadas da empresa (ligadas no desktop ou ativadas na Loja de integrações): só o nome, nunca dados de acesso. */
async function integracoesAtivas(codigo) {
	const catalogo = require('../../utils/integracoes_catalogo');
	const [ligadas, registradas] = await Promise.all([catalogo.ligadas([Number(codigo)]), catalogo.registradas([Number(codigo)])]);
	const l = ligadas.get(Number(codigo)) || new Set();
	const r = registradas.get(Number(codigo)) || new Set();
	return catalogo.INTEGRACOES.filter((i) => i.web !== 'informativa' && (l.has(i.chave) || r.has(i.chave)))
		.map((i) => ({ chave: i.chave, nome: i.nome, ligada: l.has(i.chave), tela: i.tela || null }))
		.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** GET /empresa/:id/resumo — prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		if (!(await helper.verificarPermissao(PERMISSAO.consultar, req.userId))) return semPermissao(res, 'consultar empresas', 'Consultar (315.01)');
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const [e] = await consultar(`SELECT e.FILIAL codigo, TRIM(e.RAZAO_SOCIAL) razao_social, TRIM(e.NOME_FANTASIA) nome_fantasia, TRIM(e.NOME_REDUZ) nome_reduz,
				TRIM(e.CNPJ) cnpj, TRIM(e.INSCRICAO) inscricao, TRIM(e.CMC) cmc, e.REGIME_TRIBUT regime, e.LUCRO lucro, TRIM(e.CNAE) cnae, e.CONTRIB contrib,
				TRIM(e.ENDERECO) endereco, TRIM(e.NUMERO) numero, TRIM(e.COMPLEMENTO) complemento, TRIM(e.BAIRRO) bairro, TRIM(e.CIDADE) cidade, TRIM(e.ESTADO) estado, TRIM(e.CEP) cep,
				TRIM(e.TELEFONE) telefone, TRIM(e.EMAIL) email, TRIM(e.SITE) site, IF(e.SITUACAO = 'A' AND COALESCE(e.ATIVO, 'S') <> 'N', 'A', 'I') situacao,
				e.DATA_VENCIMENTO_CERTIFICADO vencimento, e.AVISA_VENCIMENTO_CERTIFICADO avisa, e.DIAS_CERTIFICADO dias_aviso, TRIM(e.NOME_CON) contador
			FROM empresas e WHERE e.FILIAL = :codigo`, { codigo });
		if (!e) return res.status(404).json({ message: NAO_LIBERADA });

		const fin = `${P()}_financeiro`;
		const [nfe, login, usuarios, contagens] = await Promise.all([
			consultar('SELECT AMBIENTE ambiente FROM param_nfe WHERE FILIAL = :codigo ORDER BY CODIGO LIMIT 1', { codigo }).then((l) => l[0]).catch(() => null),
			parametrosCliente.empresaDoLogin().catch(() => null),
			consultar(`SELECT COUNT(*) qtd FROM usuario_filial WHERE LIG_ID_FILIAL = :codigo`, { codigo }).then((l) => Number(l[0].qtd) || 0).catch(() => 0),
			consultar(`SELECT (SELECT COUNT(*) FROM series WHERE FILIAL = :codigo AND GERAR = 'S') series, (SELECT COUNT(*) FROM transacoes WHERE FILIAL = :codigo) transacoes`, { codigo }).then((l) => l[0]).catch(() => ({})),
		]);
		const vencimento = EmpresaService.dataIso(e.vencimento);
		const dias = vencimento ? Math.round((new Date(`${vencimento}T12:00:00`) - new Date(new Date().toISOString().slice(0, 10) + 'T12:00:00')) / 86400000) : null;
		const certificado = {
			vencimento, dias, avisa: e.avisa === 'S', dias_aviso: Number(e.dias_aviso) || 0,
			alerta: dias !== null && (dias < 0 || (e.avisa === 'S' && dias <= (Number(e.dias_aviso) || 0)) || dias <= 30),
		};

		// Faturamento do mês (notas de saída não canceladas), com a permissão do gerenciador de faturamentos (033.01)
		let faturamento;
		if (await helper.verificarPermissao(PERM_FATURAMENTO.codigo, req.userId)) {
			const [f] = await consultar(`SELECT COUNT(*) notas, COALESCE(SUM(n.TOTAL_NF), 0) total FROM cad_nf n
				JOIN transacoes t ON t.FILIAL = n.FILIAL AND t.CODIGO = n.TRANSACAO
				WHERE n.FILIAL = :codigo AND t.ENT_SAI = 'S' AND COALESCE(n.CANCELADA, 'N') <> 'S'
				  AND n.DATA_EMISSAO >= DATE_FORMAT(CURDATE(), '%Y-%m-01') AND n.DATA_EMISSAO <= LAST_DAY(CURDATE())`, { codigo }).catch(() => [{}]);
			faturamento = { notas: Number(f.notas) || 0, total: Number(f.total) || 0 };
		} else faturamento = { bloqueado: true, mensagem: avisoOutra('consultar os faturamentos', PERM_FATURAMENTO.caminho) };

		// Contas a receber e a pagar em aberto, com as mesmas regras das telas do financeiro
		let receber;
		const acesso = await require('../financeiro/contas_receber').acessoRecebimentos(req);
		if (!acesso.permitido) receber = { bloqueado: true, mensagem: avisoOutra('consultar o contas a receber', 'Aba Financeiro &gt; Recebimentos &gt; Lançamentos/baixas &gt; 102 - Geral &gt; Marcar Consultar (102.01)') };
		else {
			const proprio = require('../financeiro/contas_receber').condicaoAcesso(acesso, 'cr');
			const [r] = await consultar(`SELECT COUNT(*) titulos, COALESCE(SUM(cr.VALOR), 0) total, COALESCE(SUM(IF(cr.VENCIMENTO < CURDATE(), cr.VALOR, 0)), 0) vencido
				FROM ${fin}.ct_receb cr WHERE cr.FILIAL = :codigo AND (cr.DATA_PGTO IS NULL OR cr.DATA_PGTO <= '1900-01-01') AND IFNULL(cr.AGRUP_DESTINO, 0) = 0${proprio}`,
			{ codigo, usuario: Number(req.userId) || 0 }).catch(() => [{}]);
			receber = { titulos: Number(r.titulos) || 0, total: Number(r.total) || 0, vencido: Number(r.vencido) || 0, so_os_seus: acesso.restritoAoProprio };
		}
		let pagar;
		if (!(await helper.verificarPermissao(PERM_PAGAR.codigo, req.userId))) pagar = { bloqueado: true, mensagem: avisoOutra('consultar o contas a pagar', PERM_PAGAR.caminho) };
		else {
			// Sem 115.23 só os aprovados, se a empresa usa a aprovação (utils/aprovacao_pagar.js)
			const somenteAprovados = await require('../../utils/aprovacao_pagar').exige(req, codigo);
			const [p] = await consultar(`SELECT COUNT(*) titulos, COALESCE(SUM(cp.VALOR), 0) total, COALESCE(SUM(IF(cp.VENCIMENTO < CURDATE(), cp.VALOR, 0)), 0) vencido
				FROM ${fin}.ct_pagar cp WHERE cp.FILIAL = :codigo AND (cp.DATA_PGTO IS NULL OR cp.DATA_PGTO <= '1900-01-01') AND IFNULL(cp.AGRUP_DESTINO, 0) = 0
				${somenteAprovados ? "AND cp.LIBERADO_PAGAMENTO = 'S'" : ''}`, { codigo }).catch(() => [{}]);
			pagar = { titulos: Number(p.titulos) || 0, total: Number(p.total) || 0, vencido: Number(p.vencido) || 0, somente_aprovados: somenteAprovados };
		}

		res.json({
			...e, codigo: helper.verificarCodificarPk(e.codigo), vencimento: undefined, avisa: undefined, dias_aviso: undefined,
			regime_texto: filtrosEmpresa.REGIMES[e.regime] || '', lucro_texto: filtrosEmpresa.LUCROS[e.lucro] || '',
			empresa_login: !!(login && Number(login.filial) === Number(codigo)),
			ambiente_nfe: nfe ? (filtrosEmpresa.AMBIENTES[Number(nfe.ambiente)] || null) : null,
			certificado, faturamento, receber, pagar, usuarios,
			series: Number(contagens.series) || 0, transacoes: Number(contagens.transacoes) || 0,
			integracoes: await integracoesAtivas(codigo),
		});
	} catch (erro) {
		console.error('Resumo da empresa:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo da empresa.' });
	}
};

/** GET /empresa/:id/integracoes — integrações ativas (janela "Integrações ativas", só leitura). */
module.exports.integracoes = async function (req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const data = await integracoesAtivas(codigo);
		res.json({ total: data.length, data });
	} catch (erro) {
		console.error('Integrações da empresa:', erro);
		res.status(500).json({ message: 'Erro ao consultar as integrações.' });
	}
};

/** GET /empresa/:id/usuarios — usuários liberados para a empresa (Colaboradores > Liberação de filial). */
module.exports.usuarios = async function (req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const data = await consultar(`SELECT v.CODIGO codigo, TRIM(v.APELIDO) apelido, TRIM(v.NOME) nome, TRIM(v.EMAIL) email, v.ATIVO ativo, IF(TRIM(v.SUPERVISOR) = 'S', 'S', 'N') supervisor, uf.PRIORIDADE prioridade
			FROM usuario_filial uf JOIN ${P()}_publico.cad_vend v ON v.CODIGO = uf.LIG_ID_USUARIO
			WHERE uf.LIG_ID_FILIAL = :codigo ORDER BY v.APELIDO`, { codigo });
		res.json({ total: data.length, data: data.map((u) => ({ ...u, codigo: helper.verificarCodificarPk(u.codigo) })) });
	} catch (erro) {
		console.error('Usuários da empresa:', erro);
		res.status(500).json({ message: 'Erro ao consultar os usuários liberados.' });
	}
};

/** GET /empresa/:id/series_transacoes — séries e transações da empresa (consulta; o cadastro fica no desktop). */
module.exports.seriesTransacoes = async function (req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const [series, transacoes] = await Promise.all([
			consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, TRIM(SERIE) serie, MOD_SINTEGRA modelo, ULT_NF ultima, ORIGEM origem, GERAR gerar FROM series WHERE FILIAL = :codigo ORDER BY NOME`, { codigo }),
			consultar(`SELECT CODIGO codigo, TRIM(NOME) nome, ENT_SAI ent_sai, GERA_FINANCEIRO gera_financeiro FROM transacoes WHERE FILIAL = :codigo ORDER BY NOME`, { codigo }),
		]);
		res.json({ series, transacoes });
	} catch (erro) {
		console.error('Séries e transações da empresa:', erro);
		res.status(500).json({ message: 'Erro ao consultar as séries e transações.' });
	}
};

/* ------------------------------------------------------------------ alíquota do Simples Nacional */

const MESES = ['JANEIRO', 'FEVEREIRO', 'MARÇO', 'ABRIL', 'MAIO', 'JUNHO', 'JULHO', 'AGOSTO', 'SETEMBRO', 'OUTUBRO', 'NOVEMBRO', 'DEZEMBRO'];

/** GET /empresa/:id/aliquota_simples — alíquotas mensais do Simples (tabela aliquota_simples_nacional do desktop). */
module.exports.aliquotasSimples = async function (req, res) {
	try {
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const data = await consultar(`SELECT ID_ALIQUOTA id, ANO ano, MES mes, ALIQUOTA aliquota, DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d') data, UTILIZADA utilizada
			FROM aliquota_simples_nacional WHERE FILIAL = :codigo ORDER BY ANO DESC, FIELD(MES, ${MESES.map((m) => database.escape(m)).join(',')}) DESC`, { codigo });
		res.json({ total: data.length, data: data.map((a) => ({ ...a, aliquota: Number(a.aliquota) || 0, utilizada: Number(a.utilizada) === 1 })) });
	} catch (erro) {
		console.error('Alíquotas do Simples:', erro);
		res.status(500).json({ message: 'Erro ao consultar as alíquotas do Simples Nacional.' });
	}
};

/** POST /empresa/:id/aliquota_simples { aliquota } — como no desktop, só o mês atual ou o anterior; um registro por mês. */
module.exports.incluirAliquotaSimples = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'alterar empresas', 'Alterar (315.03)');
	try {
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const hoje = new Date();
		const anterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1);
		const pedido = String(req.body.mes || '') === 'anterior' ? anterior : hoje;
		const aliquota = Number(String(req.body.aliquota ?? '').replace(',', '.'));
		if (!Number.isFinite(aliquota) || aliquota <= 0 || aliquota >= 100) return res.status(422).json({ message: 'Informe a alíquota em %, maior que zero e menor que 100.' });
		const ano = String(pedido.getFullYear());
		const mes = MESES[pedido.getMonth()];
		const [ja] = await consultar('SELECT ID_ALIQUOTA id FROM aliquota_simples_nacional WHERE FILIAL = :codigo AND ANO = :ano AND MES = :mes LIMIT 1', { codigo, ano, mes });
		if (ja) return res.status(409).json({ message: `Já existe a alíquota de ${mes.toLowerCase()}/${ano}. Exclua a atual para lançar outra.` });
		await database.query('INSERT INTO aliquota_simples_nacional (FILIAL, ANO, MES, ALIQUOTA) VALUES (:codigo, :ano, :mes, :aliquota)', { replacements: { codigo, ano, mes, aliquota: Math.round(aliquota * 100) / 100 } });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', rotulos: { aliquota_simples: 'Alíquota do Simples Nacional' },
			antes: { aliquota_simples: '' }, depois: { aliquota_simples: `${mes.toLowerCase()}/${ano}: ${aliquota.toLocaleString('pt-BR')}%` }, descricao: `empresa ${codigo}` });
		res.json({ ok: true });
	} catch (erro) {
		console.error('Incluir alíquota do Simples:', erro);
		res.status(500).json({ message: 'Erro ao gravar a alíquota do Simples Nacional.' });
	}
};

/** DELETE /empresa/:id/aliquota_simples/:aliquota — alíquota já usada em nota não sai. */
module.exports.excluirAliquotaSimples = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'alterar empresas', 'Alterar (315.03)');
	try {
		const codigo = codigoDe(req.params.id);
		if (!(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const [a] = await consultar('SELECT ID_ALIQUOTA id, ANO ano, MES mes, ALIQUOTA aliquota, UTILIZADA utilizada FROM aliquota_simples_nacional WHERE FILIAL = :codigo AND ID_ALIQUOTA = :id', { codigo, id: Number(req.params.aliquota) || 0 });
		if (!a) return res.status(404).json({ message: 'Alíquota não encontrada.' });
		if (Number(a.utilizada) === 1) return res.status(409).json({ message: 'Esta alíquota já foi usada em notas fiscais e não pode ser excluída.' });
		await database.query('DELETE FROM aliquota_simples_nacional WHERE ID_ALIQUOTA = :id', { replacements: { id: a.id } });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', rotulos: { aliquota_simples: 'Alíquota do Simples Nacional' },
			antes: { aliquota_simples: `${String(a.mes).toLowerCase()}/${a.ano}: ${Number(a.aliquota).toLocaleString('pt-BR')}%` }, depois: { aliquota_simples: '(excluída)' }, descricao: `empresa ${codigo}` });
		res.json({ ok: true });
	} catch (erro) {
		console.error('Excluir alíquota do Simples:', erro);
		res.status(500).json({ message: 'Erro ao excluir a alíquota do Simples Nacional.' });
	}
};

module.exports.PERMISSAO = PERMISSAO;
module.exports.avisoPermissao = avisoPermissao;

/**
 * POST /empresa/:id/email_teste { conta: orcamento|nfe, para, email, nome, host, porta, usuario, senha, autenticar, tls, tls_tipo }
 * — manda um e-mail de teste com o que está na tela (sem gravar). Campo não enviado vale o gravado; senha em branco, a
 * gravada. 315.03 Alterar.
 */
module.exports.emailTeste = async function (req, res) {
	if (!(await helper.verificarPermissao(PERMISSAO.alterar, req.userId))) return semPermissao(res, 'testar o e-mail da empresa', 'Alterar (315.03)');
	try {
		const emailServico = require('../../services/vendas/orcamento_email');
		const codigo = codigoDe(req.params.id);
		if (!codigo || !(await EmpresaService.liberada(req, codigo))) return res.status(404).json({ message: NAO_LIBERADA });
		const b = req.body || {};
		const tipo = b.conta === 'nfe' ? 'nfe' : 'orcamento';
		const para = String(b.para || '').trim();
		if (!emailServico.EMAIL_VALIDO.test(para)) return res.status(422).json({ message: 'Informe um e-mail válido para receber o teste.', erros: ['E-mail do teste inválido.'] });
		const col = tipo === 'nfe'
			? { nome: 'NOME_EMAIL', host: 'HOST_EMAIL', porta: 'PORTA_EMAIL', usuario: 'USUARIO_EMAIL', senha: 'SENHA_EMAIL', autenticar: 'AUTENT_EMAIL', tls: 'TLS_FISCAL', tls_tipo: 'TLS_FISCAL_TIPO', assinatura: "''" }
			: { nome: 'NOME_EMAIL_ORCAMENTO', host: 'HOST_EMAIL_ORCAMENTO', porta: 'PORTA_EMAIL_ORCAMENTO', usuario: 'USUARIO_EMAIL_ORCAMENTO', senha: 'SENHA_EMAIL_ORCAMENTO', autenticar: 'AUTENTICACAO_EMAIL_ORCAMENTO', tls: 'TLS_ORCAMENTO', tls_tipo: 'TLS_ORCAMENTO_TIPO', assinatura: 'ASSINATURA_EMAIL_ORCAMENTO' };
		const [g] = await consultar(`SELECT TRIM(EMAIL) email, ${Object.entries(col).map(([k, c]) => `${c} \`${k}\``).join(', ')} FROM ${P()}_principal.empresas WHERE FILIAL = :codigo`, { codigo });
		if (!g) return res.status(404).json({ message: NAO_LIBERADA });
		const v = (k) => (b[k] !== undefined && b[k] !== null && String(b[k]) !== '' ? b[k] : g[k]);
		const { conta, faltando } = emailServico.montarConta({
			origem: tipo, rotulo: tipo === 'nfe' ? 'conta de notas e documentos da empresa' : 'conta de orçamentos da empresa',
			email: v('email'), nome: v('nome'), host: v('host'), porta: v('porta'), usuario: v('usuario'), senha: b.senha ? b.senha : g.senha,
			autenticar: v('autenticar'), tls: v('tls'), tlsTipo: v('tls_tipo'), assinatura: v('assinatura'),
		});
		if (!conta) return res.status(422).json({ message: `Falta preencher: ${faltando.join(', ')}.`, erros: faltando });
		const r = await emailServico.testar(conta, para, { quem: `empresa ${codigo}` });
		res.json({ message: `E-mail de teste enviado para ${r.para} (remetente ${r.remetente}). Confira a caixa de entrada e o spam.` });
	} catch (erro) {
		const emailServico = require('../../services/vendas/orcamento_email');
		if (erro instanceof emailServico.ErroEmail) return res.status(erro.status).json({ message: erro.message });
		console.error('Teste do e-mail da empresa:', erro);
		res.status(500).json({ message: 'Erro ao testar o e-mail.' });
	}
};
