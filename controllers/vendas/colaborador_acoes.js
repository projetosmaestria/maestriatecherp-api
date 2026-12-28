const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const bancoEmpresa = require('../../utils/banco_empresa');
const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const filiais = require('../../utils/filiais_usuario');
const parametrosCliente = require('../../utils/parametros_cliente');
const acesso = require('../../services/vendas/colaborador_acesso');
const cadastro = require('../../services/vendas/colaborador_cadastro');
const crypto = require('crypto');
const senhas = require('../../utils/senha_sax');
const acessoContador = require('../../services/geral/acesso_contador');
const { mensagemPermissao } = require('./colaborador');

/*
 * Prévia (GET /colaborador/:id/resumo) e "Mais ações" da listagem de colaboradores, com as ações do menu de contexto
 * da consulta de colaboradores do SAX desktop (Vendedores.pas). As que o desktop deixa só para supervisor continuam
 * só para supervisor; as demais conferem a permissão do desktop. Cada gravação vai para o log de alterações.
 */

const P = () => bancoEmpresa.banco('principal');
const F = () => bancoEmpresa.banco('financeiro');
const X = () => bancoEmpresa.banco('xlog');
const consultar = (sql, replacements, transaction) => publico.query(sql, { replacements, type: QueryTypes.SELECT, transaction });
const executar = (sql, replacements, transaction) => publico.query(sql, { replacements, transaction });
const codigoDe = (req) => Number(helper.verificarDecodificarPk(req.params.id)) || 0;
const LOG = { tabela: 'cad_vend', entidade: 'Colaborador' };

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso &gt; ';
const PERMISSOES = {
	tabelas: ['396.01', 'liberar tabelas de preço ao colaborador', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; Tabelas de preço &gt; 396 - Tabela Preços do Funcionario`, 'Acessar (396.01)'],
	fornecedores: ['002.20', 'gerar a lista de fornecedores do colaborador', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores`, 'Gerar lista de fornecedores bloqueados para o colaborador (002.20)'],
	copiar: ['002.02', 'cadastrar fornecedores', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; 002 - Fornecedores`, 'Novo (002.02)'],
	conta_corrente: ['464.01', 'consultar a conta corrente do vendedor', `${CAMINHO}Aba Venda e Faturamento &gt; 464 - Conta Corrente do Vendedor`, 'Acessar (464.01)'],
	aprovacao: ['003.08', 'definir os vendedores com pedido aguardando aprovação', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; Funcionários &gt; 003 - Funcionários / Indicações`, 'Vendedores com pedido aguardando aprovação (003.08)'],
	historicos: ['202.01', 'consultar os históricos do colaborador', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; Funcionários &gt; 202 - Histórico`, 'Consulta Histórico (202.01)'],
	historico_incluir: ['202.02', 'incluir históricos no colaborador', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; Funcionários &gt; 202 - Histórico`, 'Inclui Histórico (202.02)'],
	historico_excluir: ['202.03', 'excluir históricos do colaborador', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; Funcionários &gt; 202 - Histórico`, 'Exclui Histórico (202.03)'],
	// Usuário Xkey: a consulta é de quem cadastra colaborador; alterar o vínculo de um cadastro que já existe é só do supervisor
	xkey: ['003.02', 'consultar os usuários da MaestriaTech', `${CAMINHO}Aba Venda e Faturamento &gt; Cadastros &gt; Funcionários &gt; 003 - Funcionários / Indicações`, 'Novo (003.02)'],
};
async function exigir(req, res, chave) {
	const [codigo, acao, caminho, funcao] = PERMISSOES[chave];
	if (await helper.verificarPermissao(codigo, req.userId)) return true;
	res.status(403).json({ message: mensagemPermissao(acao, funcao, caminho) });
	return false;
}
function exigirSupervisor(req, res, oque) {
	if (req.supervisor === 'S') return true;
	res.status(403).json({ message: `Somente um supervisor pode ${oque}.` });
	return false;
}

async function colaborador(codigo) {
	const [c] = await consultar('SELECT CODIGO codigo, NOME nome, APELIDO apelido, SUPERVISOR supervisor, BLOQUEADO bloqueado, CPF cpf FROM cad_vend WHERE CODIGO = :codigo', { codigo });
	return c || null;
}
const nomeLog = (c) => String(c.apelido || c.nome || '').trim();

function falha(res, erro, texto) {
	console.error(`Colaborador (${texto}):`, erro);
	res.status(500).json({ message: `Não foi possível ${texto} agora. Tente novamente.` });
}

// ---------- Prévia ----------

module.exports.resumo = async function (req, res) {
	try {
		const codigo = codigoDe(req);
		const c = await cadastro.ler(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const r = {
			codigo, nome: c.nome, apelido: c.apelido, tipo: c.tipo, cpf: c.cpf, rg: c.rg, funcao: c.funcao, ativo: c.ativo, acesso: c.acesso,
			supervisor: c.supervisor, bloqueado: c.bloqueado, comissionado: c.comissionado, data_cadastro: c.data_cadastro, data_ativacao: c.data_ativacao,
			telefone: c.telefone, celular: c.celular, email: c.email, endereco: c.endereco, numero: c.numero, bairro: c.bairro, cidade: c.cidade,
			estado: c.estado, cep: c.cep, foto_perfil: c.foto_perfil,
		};
		const [vinculos] = await consultar(`SELECT
			(SELECT TRIM(NOME) FROM ${P()}.centro_custo WHERE CODIGO = v.DEPART AND v.DEPART > 0) centro_custo,
			(SELECT TRIM(DESCRICAO) FROM ${P()}.departamento WHERE ID = v.DEPARTAMENTO_ID) departamento,
			(SELECT TRIM(DESCRICAO) FROM ${P()}.grupo_usuario WHERE ID = v.GRUPO_USUARIO_ID) grupo_usuario,
			(SELECT COUNT(*) FROM cad_clie WHERE VENDEDOR = v.CODIGO) clientes
			FROM cad_vend v WHERE v.CODIGO = :codigo`, { codigo });
		Object.assign(r, vinculos || {});

		// Acesso: só para supervisor (permissões, empresas liberadas, último acesso e senha)
		if (req.supervisor === 'S') {
			const [perm] = await consultar(`SELECT COUNT(*) qtd FROM ${P()}.permissoes WHERE VENDEDOR = :codigo`, { codigo });
			const empresas = await consultar(`SELECT uf.LIG_ID_FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), TRIM(e.RAZAO_SOCIAL)) nome
				FROM ${P()}.usuario_filial uf JOIN ${P()}.empresas e ON e.FILIAL = uf.LIG_ID_FILIAL WHERE uf.LIG_ID_USUARIO = :codigo
				GROUP BY uf.LIG_ID_FILIAL ORDER BY MIN(COALESCE(uf.PRIORIDADE, 999)), uf.LIG_ID_FILIAL`, { codigo });
			const [ultimo] = await consultar(`SELECT DATE_FORMAT(MAX(TIMESTAMP(DATA, HORA)), '%Y-%m-%d %H:%i') quando FROM ${X()}.log WHERE APELIDO = :apelido`, { apelido: c.apelido }).catch(() => [{}]);
			r.acesso_info = { permissoes: Number(perm.qtd) || 0, empresas, ultimo_acesso: (ultimo && ultimo.quando) || null, ...(await acesso.situacao(codigo)) };
			const contador = await acessoContador.lerAgora(codigo);
			if (contador.contador) r.acesso_info.contador = { valido_ate: contador.valido_ate, vencido: acessoContador.vencido(contador) };
		} else {
			r.acesso_info = { bloqueado: true, mensagem: 'Somente um supervisor vê as permissões, as empresas liberadas e a situação da senha do colaborador.' };
		}

		// Vendas faturadas (regra do painel de vendas: notas não canceladas de transações com "Gerar BI", pelo
		// vendedor das comissões da nota), nas empresas liberadas para quem consulta
		const filtroFilial = await filiais.condicao(req, 'nf.FILIAL');
		const [vendas] = await consultar(`SELECT
			COALESCE(SUM(IF(nf.DATA_EMISSAO >= DATE_FORMAT(CURDATE(), '%Y-%m-01'), nf.TOTAL_NF, 0)), 0) mes,
			COALESCE(SUM(nf.TOTAL_NF), 0) ano, COUNT(*) notas_ano,
			IF(MAX(nf.DATA_EMISSAO) > '1900-01-01', DATE_FORMAT(MAX(nf.DATA_EMISSAO), '%Y-%m-%d'), NULL) ultima
			FROM ${P()}.cad_nf nf
			JOIN ${P()}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.GERAR_BI = 'S'
			WHERE nf.DATA_EMISSAO >= DATE_FORMAT(CURDATE(), '%Y-01-01') AND IFNULL(nf.CANCELADA, 'N') <> 'S'
			  AND EXISTS (SELECT 1 FROM ${P()}.vend_nf vn WHERE vn.COD_NF = nf.CODIGO AND vn.VENDEDOR = :codigo)${filtroFilial}`, { codigo }).catch(() => [null]);
		r.vendas = vendas ? { mes: Number(vendas.mes), ano: Number(vendas.ano), notas_ano: Number(vendas.notas_ano), ultima: vendas.ultima } : null;

		const filtroCompra = await filiais.condicao(req, 'c.FILIAL');
		const [compras] = await consultar(`SELECT COUNT(*) pedidos, IF(MAX(c.DATA_CADASTRO) > '1900-01-01', DATE_FORMAT(MAX(c.DATA_CADASTRO), '%Y-%m-%d'), NULL) ultima,
			SUM(c.DATA_CADASTRO >= DATE_FORMAT(CURDATE(), '%Y-01-01')) ano
			FROM ${P()}.cad_comp c WHERE c.COMPRADOR = :codigo${filtroCompra}`, { codigo }).catch(() => [null]);
		r.compras = compras && Number(compras.pedidos) ? { pedidos: Number(compras.pedidos), ano: Number(compras.ano) || 0, ultima: compras.ultima } : null;

		if (await helper.verificarPermissao(PERMISSOES.conta_corrente[0], req.userId)) {
			const [cc] = await consultar(`SELECT SALDO_CONTA_CORRENTE saldo, LIMITE_CONTA_CORRENTE_NEGATIVO limite, CALCULO_CONTA_CORRENTE_ATIVA ativa FROM cad_vend WHERE CODIGO = :codigo`, { codigo });
			r.conta_corrente = { saldo: Number(cc.saldo) || 0, limite: Number(cc.limite) || 0, ativa: String(cc.ativa || 'S') !== 'N' };
		} else {
			const [, acao, caminho, funcao] = PERMISSOES.conta_corrente;
			r.conta_corrente = { bloqueado: true, mensagem: mensagemPermissao(acao, funcao, caminho) };
		}
		res.json(r);
	} catch (erro) { falha(res, erro, 'carregar a prévia do colaborador'); }
};

// ---------- Senha e bloqueios (só supervisor, como no desktop) ----------

module.exports.senha = async function (req, res) {
	if (!exigirSupervisor(req, res, 'alterar a senha de outro usuário')) return;
	try {
		const corpo = req.body || {};
		const trocar = corpo.trocar_proximo_acesso === true || String(corpo.trocar_proximo_acesso || '').toUpperCase() === 'S';
		const r = await acesso.definirSenha(req, codigoDe(req), corpo.senha, trocar);
		res.status(r.ok ? 200 : r.status).json({ message: r.mensagem });
	} catch (erro) { falha(res, erro, 'alterar a senha'); }
};

module.exports.bloquear = async function (req, res) {
	if (!exigirSupervisor(req, res, 'bloquear ou desbloquear colaboradores')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const novo = String((req.body || {}).bloqueado || '').toUpperCase() === 'S' ? 'S' : 'N';
		if (novo === 'S' && String(codigo) === String(req.userId)) return res.status(422).json({ message: 'Você não pode bloquear o seu próprio usuário.' });
		if (novo === 'S' && String(c.apelido).toUpperCase() === 'XKEYSTI') return res.status(422).json({ message: 'O usuário MaestriaTech não pode ser bloqueado.' });
		const antes = String(c.bloqueado || 'N').toUpperCase() === 'S' ? 'S' : 'N';
		if (antes !== novo) {
			await executar('UPDATE cad_vend SET BLOQUEADO = :novo WHERE CODIGO = :codigo', { novo, codigo });
			await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { bloqueado: antes }, depois: { bloqueado: novo }, rotulos: { bloqueado: 'Bloqueado' }, descricao: nomeLog(c) });
		}
		res.json({ message: novo === 'S' ? 'Colaborador bloqueado: ele não entra mais no sistema.' : 'Colaborador desbloqueado.', bloqueado: novo });
	} catch (erro) { falha(res, erro, 'bloquear o colaborador'); }
};

module.exports.desbloquearSenha = async function (req, res) {
	if (!exigirSupervisor(req, res, 'desbloquear usuários bloqueados por senha incorreta')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const s = await acesso.situacao(codigo);
		if (!s.tentativas) return res.status(422).json({ message: 'Este colaborador não tem tentativas de senha incorreta registradas.' });
		await acesso.zerarTentativas(codigo);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { tentativas: s.tentativas }, depois: { tentativas: 0 }, rotulos: { tentativas: 'Tentativas de senha incorreta' }, descricao: nomeLog(c) });
		res.json({ message: 'Colaborador desbloqueado: as tentativas de senha incorreta foram zeradas.' });
	} catch (erro) { falha(res, erro, 'desbloquear o colaborador'); }
};

// ---------- Listas vinculadas (excluir e incluir, como o desktop) ----------

/*
 * Cada lista: opcoes (o que pode ser marcado), atuais (o que está gravado), gravar (troca tudo numa transação).
 * `padrao`: a lista tem um item padrão (setores, contas, tabelas de preço).
 */
// Tipos e formatos de publico.config_impressao (comentário da coluna TIPO_DOC)
const TIPO_IMPRESSAO = { C: 'Contrato', DV: 'Devolução de venda', OC: 'Orçamento de compra', OV: 'Orçamento de venda', OS: 'Ordem de serviço', PC: 'Pedido de compra', PL: 'Planejamento', PR: 'Produção', PV: 'Pedido de venda', LT: 'Laudo técnico', EM: 'Envio de e-mail' };
const FORMATO_IMPRESSAO = { H: 'HTML', M: 'Matricial', T: 'Texto' };

const LISTAS = {
	filiais: {
		rotulo: 'Empresas liberadas', supervisor: 'alterar a liberação de filial',
		opcoes: () => consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL))) texto, ATIVO = 'N' inativo FROM ${P()}.empresas ORDER BY FILIAL`),
		atuais: (codigo) => consultar(`SELECT LIG_ID_FILIAL valor, MIN(COALESCE(PRIORIDADE, 999)) prioridade FROM ${P()}.usuario_filial WHERE LIG_ID_USUARIO = :codigo GROUP BY LIG_ID_FILIAL ORDER BY prioridade, valor`, { codigo }),
		// Empresas que não existem mais (órfãs) aparecem para o supervisor e são mantidas ao gravar
		orfaos: (codigo) => consultar(`SELECT DISTINCT uf.LIG_ID_FILIAL valor FROM ${P()}.usuario_filial uf LEFT JOIN ${P()}.empresas e ON e.FILIAL = uf.LIG_ID_FILIAL WHERE uf.LIG_ID_USUARIO = :codigo AND e.FILIAL IS NULL`, { codigo }),
		gravar: async (codigo, itens, t) => {
			await executar(`DELETE uf FROM ${P()}.usuario_filial uf JOIN ${P()}.empresas e ON e.FILIAL = uf.LIG_ID_FILIAL WHERE uf.LIG_ID_USUARIO = :codigo`, { codigo }, t);
			let prioridade = 1;
			for (const i of itens) await executar(`INSERT INTO ${P()}.usuario_filial (LIG_ID_USUARIO, LIG_ID_FILIAL, PRIORIDADE) VALUES (:codigo, :f, :p)`, { codigo, f: i.valor, p: prioridade++ }, t);
		},
	},
	setores: {
		rotulo: 'Setores', supervisor: 'alterar os setores do colaborador', padrao: true,
		opcoes: () => consultar(`SELECT s.CODIGO valor, CONCAT(s.NOME, ' (empresa ', s.FILIAL, ')') texto, s.ATIVO = 'N' inativo FROM ${P()}.setores s ORDER BY s.FILIAL, s.NOME`),
		atuais: (codigo) => consultar('SELECT COD_SETOR valor, PADRAO padrao FROM setores_vendedor WHERE VENDEDOR = :codigo', { codigo }),
		gravar: async (codigo, itens, t) => {
			await executar('DELETE FROM setores_vendedor WHERE VENDEDOR = :codigo', { codigo }, t);
			for (const i of itens) await executar('INSERT INTO setores_vendedor (VENDEDOR, COD_SETOR, PADRAO) VALUES (:codigo, :v, :p)', { codigo, v: i.valor, p: i.padrao ? 'S' : 'N' }, t);
		},
	},
	contas: {
		rotulo: 'Contas movimento', supervisor: 'alterar as contas movimento do colaborador', padrao: true,
		opcoes: () => consultar(`SELECT CODIGO valor, TRIM(NOME) nome, TRIM(AGENCIA) agencia, TRIM(CONTA) conta, ATIVA = 'N' inativo FROM ${F()}.ct_mvto ORDER BY ATIVA = 'N', NOME`)
			.then((l) => l.map((o) => ({ ...o, texto: `${o.nome}${o.conta ? ` · ag. ${o.agencia} c/c ${o.conta}` : ''}` }))),
		atuais: (codigo) => consultar(`SELECT CONTA valor, PADRAO padrao FROM ${F()}.conta_vendedor WHERE VENDEDOR = :codigo`, { codigo }),
		gravar: async (codigo, itens, t) => {
			await executar(`DELETE FROM ${F()}.conta_vendedor WHERE VENDEDOR = :codigo`, { codigo }, t);
			for (const i of itens) await executar(`INSERT INTO ${F()}.conta_vendedor (VENDEDOR, CONTA, PADRAO) VALUES (:codigo, :v, :p)`, { codigo, v: i.valor, p: i.padrao ? 'S' : 'N' }, t);
		},
	},
	tabelas: {
		rotulo: 'Tabelas de preço', permissao: 'tabelas', padrao: true,
		opcoes: () => consultar("SELECT CODIGO valor, TRIM(DESCRICAO) texto, ATIVO = 'N' inativo FROM tab_precos ORDER BY ATIVO = 'N', DESCRICAO"),
		atuais: (codigo) => consultar('SELECT COD_TABELA valor, PADRAO padrao FROM tabprecos_vendedor WHERE VENDEDOR = :codigo', { codigo }),
		gravar: async (codigo, itens, t) => {
			await executar('DELETE FROM tabprecos_vendedor WHERE VENDEDOR = :codigo', { codigo }, t);
			for (const i of itens) await executar('INSERT INTO tabprecos_vendedor (VENDEDOR, COD_TABELA, PADRAO) VALUES (:codigo, :v, :p)', { codigo, v: i.valor, p: i.padrao ? 'S' : 'N' }, t);
		},
	},
	/*
	 * Configurações de impressão de vendas, orçamentos e pedidos (uPermissaoConfiguracaoImpressao.pas): no desktop,
	 * quem não é supervisor só usa os modelos de publico.config_impressao liberados aqui. Liberação de modelo que não
	 * existe mais (órfã) é mantida ao gravar.
	 */
	impressao: {
		rotulo: 'Configurações de impressão', supervisor: 'alterar as configurações de impressão do colaborador',
		opcoes: () => consultar(`SELECT g.CODIGO valor, TRIM(g.DESCRICAO) descricao, g.TIPO_DOC tipo, g.FORMATO formato, g.FILIAL filial
			FROM ${bancoEmpresa.banco('publico')}.config_impressao g ORDER BY g.CODIGO`)
			.then((l) => l.map((o) => ({ ...o, texto: `${o.valor} - ${o.descricao || '(sem descrição)'} · ${TIPO_IMPRESSAO[o.tipo] || o.tipo} · ${FORMATO_IMPRESSAO[o.formato] || 'Texto'}${Number(o.filial) ? ` · empresa ${o.filial}` : ''}` }))),
		atuais: (codigo) => consultar(`SELECT DISTINCT CONFIGURACAO_IMPRESSAO_ID valor FROM ${P()}.usuario_configuracao_impressao WHERE USUARIO_ID = :codigo`, { codigo }),
		orfaos: (codigo) => consultar(`SELECT DISTINCT u.CONFIGURACAO_IMPRESSAO_ID valor FROM ${P()}.usuario_configuracao_impressao u
			LEFT JOIN ${bancoEmpresa.banco('publico')}.config_impressao g ON g.CODIGO = u.CONFIGURACAO_IMPRESSAO_ID
			WHERE u.USUARIO_ID = :codigo AND g.CODIGO IS NULL`, { codigo }),
		gravar: async (codigo, itens, t) => {
			await executar(`DELETE u FROM ${P()}.usuario_configuracao_impressao u JOIN ${bancoEmpresa.banco('publico')}.config_impressao g ON g.CODIGO = u.CONFIGURACAO_IMPRESSAO_ID WHERE u.USUARIO_ID = :codigo`, { codigo }, t);
			for (const i of itens) await executar(`INSERT INTO ${P()}.usuario_configuracao_impressao (USUARIO_ID, CONFIGURACAO_IMPRESSAO_ID) VALUES (:codigo, :v)`, { codigo, v: i.valor }, t);
		},
	},
	aprovacao: {
		rotulo: 'Vendedores com pedido aguardando aprovação', permissao: 'aprovacao',
		opcoes: (codigo) => consultar("SELECT CODIGO valor, CONCAT(CODIGO, ' - ', TRIM(NOME), IF(TRIM(APELIDO) <> '', CONCAT(' (', TRIM(APELIDO), ')'), '')) texto, ATIVO = 'N' inativo FROM cad_vend WHERE CODIGO <> :codigo ORDER BY ATIVO = 'N', NOME", { codigo }),
		atuais: (codigo) => consultar(`SELECT VENDEDOR_ID valor FROM ${P()}.usuario_aprovacao_pedido WHERE USUARIO_ID = :codigo`, { codigo }),
		gravar: async (codigo, itens, t) => {
			await executar(`DELETE FROM ${P()}.usuario_aprovacao_pedido WHERE USUARIO_ID = :codigo`, { codigo }, t);
			for (const i of itens) await executar(`INSERT INTO ${P()}.usuario_aprovacao_pedido (USUARIO_ID, VENDEDOR_ID) VALUES (:codigo, :v)`, { codigo, v: i.valor }, t);
		},
	},
};

async function podeLista(req, res, lista) {
	if (lista.supervisor) return exigirSupervisor(req, res, lista.supervisor);
	return exigir(req, res, lista.permissao);
}

/** GET /colaborador/:id/<lista> — opções, marcados e o padrão. */
module.exports.lerLista = (nome) => async function (req, res) {
	const lista = LISTAS[nome];
	if (!await podeLista(req, res, lista)) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const [opcoes, atuais, orfaos] = await Promise.all([lista.opcoes(codigo), lista.atuais(codigo), lista.orfaos ? lista.orfaos(codigo) : []]);
		const marcados = new Map(atuais.map((a, i) => [Number(a.valor), { padrao: String(a.padrao || '').toUpperCase() === 'S', ordem: i }]));
		res.json({
			titulo: lista.rotulo, padrao: !!lista.padrao, supervisor_alvo: String(c.supervisor || '').toUpperCase() === 'S',
			itens: opcoes.map((o) => ({ valor: Number(o.valor), texto: o.texto, inativo: !!Number(o.inativo), marcado: marcados.has(Number(o.valor)), padrao: !!(marcados.get(Number(o.valor)) || {}).padrao, ordem: (marcados.get(Number(o.valor)) || {}).ordem ?? null })),
			orfaos: orfaos.map((o) => Number(o.valor)),
		});
	} catch (erro) { falha(res, erro, `carregar ${lista.rotulo.toLowerCase()}`); }
};

/** PUT /colaborador/:id/<lista> { itens: [{ valor, padrao }] } — troca a lista inteira. */
module.exports.gravarLista = (nome) => async function (req, res) {
	const lista = LISTAS[nome];
	if (!await podeLista(req, res, lista)) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const pedidos = Array.isArray((req.body || {}).itens) ? req.body.itens : [];
		const validos = new Map((await lista.opcoes(codigo)).map((o) => [Number(o.valor), o.texto]));
		const itens = [];
		const erros = [];
		for (const i of pedidos) {
			const valor = Number(i && i.valor);
			if (!validos.has(valor)) { erros.push(`Código ${i && i.valor} não existe.`); continue; }
			if (!itens.some((x) => x.valor === valor)) itens.push({ valor, padrao: !!(i.padrao) });
		}
		if (lista.padrao && itens.filter((i) => i.padrao).length > 1) erros.push('Marque só um item como padrão.');
		if (erros.length) return res.status(422).json({ message: erros.join(' '), erros });

		const antes = (await lista.atuais(codigo)).map((a) => `${validos.get(Number(a.valor)) || a.valor}${String(a.padrao || '').toUpperCase() === 'S' ? ' (padrão)' : ''}`);
		await publico.transaction((t) => lista.gravar(codigo, itens, t));
		const depois = itens.map((i) => `${validos.get(i.valor)}${i.padrao ? ' (padrão)' : ''}`);
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { [nome]: antes.join('; ') }, depois: { [nome]: depois.join('; ') }, rotulos: { [nome]: lista.rotulo }, descricao: nomeLog(c) });
		res.json({ message: `${lista.rotulo}: alterações gravadas.` });
	} catch (erro) { falha(res, erro, `gravar ${lista.rotulo.toLowerCase()}`); }
};

// ---------- Transações por empresa (só supervisor) ----------

module.exports.transacoes = async function (req, res) {
	if (!exigirSupervisor(req, res, 'alterar as transações do colaborador')) return;
	try {
		const codigo = codigoDe(req);
		if (!await colaborador(codigo)) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const empresas = await consultar(`SELECT FILIAL valor, CONCAT(FILIAL, ' - ', COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL))) texto FROM ${P()}.empresas ORDER BY FILIAL`);
		const empresa = Number(req.query.empresa) || (empresas[0] && empresas[0].valor) || 0;
		const [opcoes, atuais] = await Promise.all([
			consultar(`SELECT CODIGO valor, TRIM(NOME) nome, ENT_SAI es FROM ${P()}.transacoes WHERE FILIAL = :empresa ORDER BY NOME`, { empresa })
				.then((l) => l.map((o) => ({ valor: o.valor, texto: `${o.valor} - ${o.nome}${o.es === 'E' ? ' (entrada)' : o.es === 'S' ? ' (saída)' : ''}` }))),
			consultar(`SELECT COD_TRANSACAO valor FROM ${P()}.transacoes_vendedor WHERE VENDEDOR = :codigo AND EMPRESA = :empresa`, { codigo, empresa }),
		]);
		const marcados = new Set(atuais.map((a) => Number(a.valor)));
		res.json({ empresa, empresas, itens: opcoes.map((o) => ({ valor: Number(o.valor), texto: o.texto, marcado: marcados.has(Number(o.valor)) })) });
	} catch (erro) { falha(res, erro, 'carregar as transações'); }
};

module.exports.gravarTransacoes = async function (req, res) {
	if (!exigirSupervisor(req, res, 'alterar as transações do colaborador')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const empresa = Number((req.body || {}).empresa) || 0;
		const validas = new Map((await consultar(`SELECT CODIGO valor, TRIM(NOME) texto FROM ${P()}.transacoes WHERE FILIAL = :empresa`, { empresa })).map((o) => [Number(o.valor), o.texto]));
		if (!validas.size) return res.status(422).json({ message: 'Empresa sem transações cadastradas.' });
		const itens = [...new Set((req.body.itens || []).map(Number))];
		const invalidas = itens.filter((v) => !validas.has(v));
		if (invalidas.length) return res.status(422).json({ message: `Transação(ões) ${invalidas.join(', ')} não existe(m) nesta empresa.` });
		const antes = (await consultar(`SELECT COD_TRANSACAO valor FROM ${P()}.transacoes_vendedor WHERE VENDEDOR = :codigo AND EMPRESA = :empresa`, { codigo, empresa })).map((a) => validas.get(Number(a.valor)) || a.valor);
		await publico.transaction(async (t) => {
			await executar(`DELETE FROM ${P()}.transacoes_vendedor WHERE VENDEDOR = :codigo AND EMPRESA = :empresa`, { codigo, empresa }, t);
			for (const v of itens) await executar(`INSERT INTO ${P()}.transacoes_vendedor (VENDEDOR, COD_TRANSACAO, EMPRESA) VALUES (:codigo, :v, :empresa)`, { codigo, v, empresa }, t);
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { transacoes: antes.join('; ') }, depois: { transacoes: itens.map((v) => validas.get(v)).join('; ') }, rotulos: { transacoes: `Transações liberadas (empresa ${empresa})` }, descricao: nomeLog(c) });
		res.json({ message: 'Transações gravadas.' });
	} catch (erro) { falha(res, erro, 'gravar as transações'); }
};

// ---------- Lista de fornecedores do colaborador (002.20 + parâmetro FORNECEDOR_COLABORADOR) ----------

module.exports.fornecedores = async function (req, res) {
	if (!await exigir(req, res, 'fornecedores')) return;
	try {
		const codigo = codigoDe(req);
		if (!await colaborador(codigo)) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const p = await parametrosCliente.sistema().catch(() => ({}));
		const modo = String(p.FORNECEDOR_COLABORADOR || 'B').toUpperCase() === 'L' ? 'L' : 'B';
		const lista = await consultar(`SELECT fc.FORNECEDOR_ID codigo, COALESCE(NULLIF(TRIM(f.NOME_FANTASIA), ''), TRIM(f.RAZAO_SOCIAL)) nome, f.CNPJ cnpj, f.CIDADE cidade, f.ESTADO estado
			FROM fornecedor_colaborador fc JOIN cad_forn f ON f.CODIGO = fc.FORNECEDOR_ID WHERE fc.COLABORADOR_ID = :codigo ORDER BY nome`, { codigo });
		res.json({ modo, titulo: modo === 'L' ? 'Fornecedores liberados' : 'Fornecedores bloqueados', data: lista, total: lista.length });
	} catch (erro) { falha(res, erro, 'carregar a lista de fornecedores'); }
};

module.exports.gravarFornecedores = async function (req, res) {
	if (!await exigir(req, res, 'fornecedores')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const ids = [...new Set(((req.body || {}).fornecedores || []).map(Number).filter(Boolean))];
		const existentes = ids.length ? (await consultar('SELECT CODIGO codigo FROM cad_forn WHERE CODIGO IN (:ids)', { ids })).map((f) => Number(f.codigo)) : [];
		const invalidos = ids.filter((i) => !existentes.includes(i));
		if (invalidos.length) return res.status(422).json({ message: `Fornecedor(es) ${invalidos.join(', ')} não existe(m).` });
		const antes = (await consultar('SELECT FORNECEDOR_ID f FROM fornecedor_colaborador WHERE COLABORADOR_ID = :codigo ORDER BY FORNECEDOR_ID', { codigo })).map((x) => x.f);
		await publico.transaction(async (t) => {
			await executar('DELETE FROM fornecedor_colaborador WHERE COLABORADOR_ID = :codigo', { codigo }, t);
			for (const f of ids) await executar('INSERT INTO fornecedor_colaborador (COLABORADOR_ID, FORNECEDOR_ID) VALUES (:codigo, :f)', { codigo, f }, t);
		});
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { fornecedores: antes.join(', ') }, depois: { fornecedores: ids.sort((a, b) => a - b).join(', ') }, rotulos: { fornecedores: 'Lista de fornecedores (códigos)' }, descricao: nomeLog(c) });
		res.json({ message: 'Lista de fornecedores gravada.' });
	} catch (erro) { falha(res, erro, 'gravar a lista de fornecedores'); }
};

// ---------- Copiar para o cadastro de fornecedores (002.02 + "Permitir CPF/CNPJ repetido") ----------

module.exports.copiarFornecedor = async function (req, res) {
	if (!await exigir(req, res, 'copiar')) return;
	try {
		const codigo = codigoDe(req);
		const [v] = await consultar(`SELECT CODIGO, NOME, APELIDO, CPF, RG, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP, COD_CIDADE_IBGE, COD_PAIS_IBGE,
			TELEFONE, CELULAR, EMAIL, FORNECEDOR_COPIA_ID FROM cad_vend WHERE CODIGO = :codigo`, { codigo });
		if (!v) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const doc = cadastro.digitos(v.CPF);
		if (doc && !/^0+$/.test(doc)) {
			const [existe] = await consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), TRIM(RAZAO_SOCIAL)) nome FROM cad_forn
				WHERE REPLACE(REPLACE(REPLACE(CNPJ, '.', ''), '/', ''), '-', '') = :doc LIMIT 1`, { doc });
			if (existe) {
				if (!Number(v.FORNECEDOR_COPIA_ID)) await executar('UPDATE cad_vend SET FORNECEDOR_COPIA_ID = :f WHERE CODIGO = :codigo', { f: existe.codigo, codigo });
				const empresa = await parametrosCliente.empresaDoLogin();
				if (!empresa || String(empresa.CPF_REPETIDO || '').toUpperCase() !== 'S') {
					return res.status(409).json({ message: `Este colaborador já está cadastrado como o fornecedor ${existe.codigo} - ${existe.nome} (mesmo CPF/CNPJ). O parâmetro da empresa "Permitir CPF/CNPJ repetido" está desligado.`, fornecedor: existe.codigo });
				}
			}
		}
		const juridica = doc.length === 14;
		const [id] = await publico.query(`INSERT INTO cad_forn (RAZAO_SOCIAL, NOME_FANTASIA, FIS_JUR, CNPJ, INSCRICAO, ENDERECO, NUMERO, COMPLEMENTO, BAIRRO, CIDADE, ESTADO, CEP,
			COD_CIDADE_IBGE, TELEFONE, CELULAR, EMAIL, ATIVO, DATA_CADASTRO, VENDEDOR_COPIA_ID, OBSERVACOES)
			VALUES (:nome, :apelido, :fj, :cpf, :rg, :endereco, :numero, :complemento, :bairro, :cidade, :estado, :cep, :ibge, :telefone, :celular, :email, 'S', CURDATE(), :codigo, '')`,
		{
			replacements: {
				nome: String(v.NOME || '').slice(0, 100), apelido: String(v.APELIDO || v.NOME || '').slice(0, 100), fj: juridica ? 'J' : 'F', cpf: v.CPF, rg: v.RG,
				endereco: v.ENDERECO, numero: v.NUMERO, complemento: v.COMPLEMENTO, bairro: v.BAIRRO, cidade: v.CIDADE, estado: v.ESTADO, cep: v.CEP,
				ibge: Number(v.COD_CIDADE_IBGE) || 0, telefone: v.TELEFONE, celular: v.CELULAR, email: v.EMAIL, codigo,
			},
			type: QueryTypes.INSERT,
		});
		await executar('UPDATE cad_vend SET FORNECEDOR_COPIA_ID = :f WHERE CODIGO = :codigo', { f: id, codigo });
		await auditoria.registrar(req, { tabela: 'cad_forn', entidade: 'Fornecedor', registroId: id, acao: 'I', depois: { razao_social: v.NOME, nome_fantasia: v.APELIDO, cnpj: v.CPF }, rotulos: { razao_social: 'Razão social', nome_fantasia: 'Nome fantasia', cnpj: 'CNPJ/CPF' }, descricao: `cópia do colaborador ${codigo}` });
		res.json({ message: `Fornecedor ${id} cadastrado com os dados do colaborador.`, fornecedor: id });
	} catch (erro) { falha(res, erro, 'copiar o colaborador para fornecedores'); }
};

// ---------- Conta corrente do vendedor (464.01): lançamentos, nas empresas liberadas para quem consulta ----------

module.exports.contaCorrente = async function (req, res) {
	if (!await exigir(req, res, 'conta_corrente')) return;
	try {
		const codigo = codigoDe(req);
		const [c] = await consultar('SELECT SALDO_CONTA_CORRENTE saldo, LIMITE_CONTA_CORRENTE_NEGATIVO limite FROM cad_vend WHERE CODIGO = :codigo', { codigo });
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
		const offset = Math.max(Number(req.query.offset) || 0, 0);
		const filtro = await filiais.condicao(req, 'l.EMPRESA_ID');
		const base = `FROM ${P()}.lancamento_conta_corrente l WHERE l.USUARIO_VENDEDOR_ID = :codigo${filtro}`;
		const [total] = await consultar(`SELECT COUNT(*) qtd ${base}`, { codigo });
		const data = await consultar(`SELECT l.ID id, DATE_FORMAT(l.DATA_LANCAMENTO, '%Y-%m-%d %H:%i') data, l.TIPO_DOCUMENTO documento, l.TIPO_MOVIMENTO movimento,
			l.VALOR valor, TRIM(l.DESCRICAO) descricao, l.FATURAMENTO_ID nota, l.EMPRESA_ID empresa
			${base} ORDER BY l.DATA_LANCAMENTO DESC, l.ID DESC LIMIT ${limit} OFFSET ${offset}`, { codigo });
		res.json({ saldo: Number(c.saldo) || 0, limite: Number(c.limite) || 0, total: Number(total.qtd) || 0, data: data.map((l) => ({ ...l, valor: Number(l.valor) })) });
	} catch (erro) { falha(res, erro, 'carregar a conta corrente'); }
};

// ---------- Históricos (observações sobre o colaborador; HistoricoVend.pas do desktop, tabela cad_vend_auditoria) ----------

const MAX_HISTORICO = 4000;

/** GET /colaborador/:id/historicos — observações do colaborador, da mais recente para a mais antiga (202.01). */
module.exports.historicos = async function (req, res) {
	if (!await exigir(req, res, 'historicos')) return;
	try {
		const codigo = codigoDe(req);
		if (!await colaborador(codigo)) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
		const offset = Math.max(Number(req.query.offset) || 0, 0);
		const [total] = await consultar('SELECT COUNT(*) qtd FROM cad_vend_auditoria WHERE LIG_ID_USUARIO_HIST = :codigo', { codigo });
		const data = await consultar(`SELECT a.ID_AUDITORIA id, DATE_FORMAT(a.DATA_REGISTRO, '%Y-%m-%d') data, TIME_FORMAT(a.HORA_REGISTRO, '%H:%i') hora,
			a.LIG_ID_USUARIO usuario_id, TRIM(COALESCE(NULLIF(TRIM(u.APELIDO), ''), u.NOME)) usuario, a.MENSAGEM mensagem
			FROM cad_vend_auditoria a LEFT JOIN cad_vend u ON u.CODIGO = a.LIG_ID_USUARIO
			WHERE a.LIG_ID_USUARIO_HIST = :codigo
			ORDER BY a.DATA_REGISTRO DESC, a.HORA_REGISTRO DESC, a.ID_AUDITORIA DESC LIMIT ${limit} OFFSET ${offset}`, { codigo });
		res.json({ total: Number(total.qtd) || 0, data });
	} catch (erro) { falha(res, erro, 'carregar os históricos'); }
};

/** POST /colaborador/:id/historicos { mensagem } — inclui uma observação com data, hora e quem registrou (202.02). */
module.exports.incluirHistorico = async function (req, res) {
	if (!await exigir(req, res, 'historico_incluir')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const mensagem = String((req.body || {}).mensagem || '').trim();
		if (!mensagem) return res.status(422).json({ message: 'Escreva o histórico.', erros: ['Escreva o histórico.'] });
		if (mensagem.length > MAX_HISTORICO) return res.status(422).json({ message: `O histórico pode ter até ${MAX_HISTORICO} caracteres.`, erros: [`O histórico pode ter até ${MAX_HISTORICO} caracteres.`] });
		const [r] = await executar(`INSERT INTO cad_vend_auditoria (LIG_ID_USUARIO, LIG_ID_USUARIO_HIST, MENSAGEM, DATA_REGISTRO, HORA_REGISTRO)
			VALUES (:usuario, :codigo, :mensagem, CURRENT_DATE, CURRENT_TIME)`, { usuario: Number(req.userId) || 0, codigo, mensagem });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { historico: '' }, depois: { historico: mensagem }, rotulos: { historico: 'Histórico incluído' }, descricao: nomeLog(c) });
		res.json({ message: 'Histórico incluído.', id: r });
	} catch (erro) { falha(res, erro, 'incluir o histórico'); }
};

/** DELETE /colaborador/:id/historicos/:historico — exclui a observação (202.03), como o "Excluir histórico" do desktop. */
module.exports.excluirHistorico = async function (req, res) {
	if (!await exigir(req, res, 'historico_excluir')) return;
	try {
		const codigo = codigoDe(req);
		const id = Number(req.params.historico) || 0;
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const [h] = await consultar('SELECT MENSAGEM mensagem FROM cad_vend_auditoria WHERE ID_AUDITORIA = :id AND LIG_ID_USUARIO_HIST = :codigo', { id, codigo });
		if (!h) return res.status(404).json({ message: 'Histórico não encontrado neste colaborador.' });
		await executar('DELETE FROM cad_vend_auditoria WHERE ID_AUDITORIA = :id AND LIG_ID_USUARIO_HIST = :codigo', { id, codigo });
		await auditoria.registrar(req, { ...LOG, registroId: codigo, acao: 'A', antes: { historico: h.mensagem }, depois: { historico: '' }, rotulos: { historico: 'Histórico excluído' }, descricao: nomeLog(c) });
		res.json({ message: 'Histórico excluído.' });
	} catch (erro) { falha(res, erro, 'excluir o histórico'); }
};

// ---------- Acesso do contador (docs/contador/01_decisoes.md) ----------

/* GET /colaborador/:id/acesso_contador: { disponivel, contador, valido_ate, vencido, supervisor, xkey_vinculado } */
module.exports.lerAcessoContador = async function (req, res) {
	if (!exigirSupervisor(req, res, 'consultar o acesso do contador')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const atual = await acessoContador.lerAgora(codigo);
		if (!atual.disponivel) return res.json({ disponivel: false, message: acessoContador.MSG_SEM_COLUNA });
		res.json({ ...atual, vencido: acessoContador.vencido(atual), supervisor: helper.ehSupervisor(c.supervisor), xkey_vinculado: await temUsuarioXkey(codigo) });
	} catch (erro) { falha(res, erro, 'consultar o acesso do contador'); }
};

async function temUsuarioXkey(codigo) {
	if (!(await colaboradorXkey.disponivel())) return false;
	return (await colaboradorXkey.vinculos()).some((v) => Number(v.codigo) === codigo);
}

/*
 * PUT /colaborador/:id/acesso_contador { contador: S|N, valido_ate: AAAA-MM-DD | null }: só supervisor ou acesso
 * restrito. Ao virar contador, a senha do SAX passa a uma aleatória que ninguém conhece (a senha em branco do cadastro
 * novo deixaria criar uma no primeiro acesso, e a antiga continuaria valendo no desktop).
 */
module.exports.gravarAcessoContador = async function (req, res) {
	if (!exigirSupervisor(req, res, 'alterar o acesso do contador')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		const antes = await acessoContador.lerAgora(codigo);
		if (!antes.disponivel) return res.status(409).json({ message: acessoContador.MSG_SEM_COLUNA });

		const corpo = req.body || {};
		if (!['S', 'N'].includes(corpo.contador)) return res.status(422).json({ message: 'Informe se o colaborador é contador (S ou N).' });
		const contador = corpo.contador === 'S';
		const validoAte = contador ? acessoContador.dataInformada(corpo.valido_ate) : null;
		const erros = [];
		if (validoAte === undefined) erros.push('Acesso até: data inválida.');
		else if (validoAte && validoAte < acessoContador.hoje() && validoAte !== antes.valido_ate) erros.push('Acesso até: a data já passou.');
		if (contador) {
			if (String(c.apelido || '').trim().toUpperCase() === 'XKEYSTI') erros.push('O usuário XKEYSTI é do suporte do sistema e não pode ser contador.');
			if (codigo === Number(req.userId)) erros.push('Você não pode transformar o seu próprio usuário em contador.');
			if (helper.ehSupervisor(c.supervisor)) erros.push('Supervisor: desmarque no cadastro antes. O contador não pode ser supervisor.');
			if (!(await temUsuarioXkey(codigo))) erros.push('Usuário MaestriaTech: vincule antes em Mais ações > Usuário MaestriaTech. É por ele que o contador entra.');
		}
		if (erros.length) return res.status(422).json({ message: `Não foi possível gravar o acesso do contador. ${erros.join(' ')}`, erros });

		const novo = contador && !antes.contador;
		await executar(`UPDATE cad_vend SET TIPO_ACESSO = :tipo, ACESSO_VALIDO_ATE = :ate${novo ? ', SENHA = :senha, ULT_SENHA = CURDATE()' : ''} WHERE CODIGO = :codigo`,
			{ tipo: contador ? 'CONTADOR' : 'INTERNO', ate: validoAte, codigo, ...(novo ? { senha: senhas.sha256(crypto.randomBytes(32).toString('hex')) } : {}) });
		acessoContador.esquecer(codigo);
		const paraLog = (a) => ({ tipo_acesso: a.contador ? 'Contador' : 'Interno', acesso_valido_ate: a.valido_ate || '' });
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A', antes: { ...paraLog(antes), ...(novo ? { senha: 'anterior' } : {}) },
			depois: { ...paraLog({ contador, valido_ate: validoAte }), ...(novo ? { senha: 'desativada' } : {}) },
			rotulos: { tipo_acesso: 'Tipo de acesso', acesso_valido_ate: 'Acesso até', senha: 'Senha' }, descricao: nomeLog(c),
		});
		const message = contador ? 'Acesso do contador gravado. Confira as permissões e as empresas liberadas para ele.'
			: antes.contador ? 'O colaborador deixou de ser contador. Defina uma senha em Mais ações > Alterar senha se ele for entrar por usuário e senha.' : 'Nada foi alterado.';
		res.json({ message, contador, valido_ate: validoAte });
	} catch (erro) { falha(res, erro, 'gravar o acesso do contador'); }
};

// ---------- Usuário Xkey (login pelo e-mail e senha da Xkey) ----------

/*
 * Vínculo do colaborador com o usuário da Xkey (saxwebv2) em cad_vend.XKEY_USUARIO_ID: com ele, o colaborador entra
 * no SAX Web e no aplicativo pelo e-mail e senha da Xkey (POST /auth/xkey). Consulta quem cadastra colaborador (003.02);
 * alterar o vínculo de um cadastro que já existe é só do supervisor (ou acesso restrito), como a troca de senha: com a
 * 003.02 dava para vincular a própria conta Xkey ao cadastro de um supervisor e entrar como ele. Regras e lista da Xkey em services/vendas/colaborador_xkey.js (o mesmo usuário
 * não fica em dois colaboradores: 409). Sem a coluna (script_cad_vend_xkey_usuario.sql) a tela avisa.
 */
const colaboradorXkey = require('../../services/vendas/colaborador_xkey');

/* GET /colaborador/xkey_usuarios: usuários da Xkey do CNPJ para o cadastro novo (com o colaborador de cada um, se houver) */
module.exports.usuariosXkey = async function (req, res) {
	if (!await exigir(req, res, 'xkey')) return;
	try {
		if (!(await colaboradorXkey.disponivel())) return res.json({ disponivel: false, message: colaboradorXkey.MSG_SEM_COLUNA, usuarios: [] });
		if (!req.empresa || !req.empresa.cnpj) return res.json({ disponivel: false, message: colaboradorXkey.MSG_SEM_CNPJ, usuarios: [] });
		res.json({ disponivel: true, usuarios: await colaboradorXkey.usuarios(req.empresa.cnpj) });
	} catch (erro) {
		if (erro.status) return res.status(erro.status).json({ message: erro.message });
		falha(res, erro, 'consultar os usuários da MaestriaTech');
	}
};

/* GET /colaborador/:id/xkey_usuario: vínculo atual e os usuários da Xkey do CNPJ (com o colaborador de cada um, se houver) */
module.exports.lerXkeyUsuario = async function (req, res) {
	if (!await exigir(req, res, 'xkey')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		if (!(await colaboradorXkey.disponivel())) return res.json({ disponivel: false, message: colaboradorXkey.MSG_SEM_COLUNA, vinculo: null, usuarios: [] });
		if (!req.empresa || !req.empresa.cnpj) return res.status(422).json({ message: colaboradorXkey.MSG_SEM_CNPJ });
		const vinculos = await colaboradorXkey.vinculos();
		const atual = vinculos.find((v) => Number(v.codigo) === codigo);
		const usuarios = await colaboradorXkey.usuarios(req.empresa.cnpj, vinculos);
		const idAtual = atual ? Number(atual.xkey) : null;
		const vinculo = idAtual ? (usuarios.find((u) => u.id === idAtual) || { id: idAtual, nome: '', email: '', fora_do_cnpj: true }) : null;
		res.json({ disponivel: true, vinculo, usuarios });
	} catch (erro) {
		if (erro.status) return res.status(erro.status).json({ message: erro.message });
		falha(res, erro, 'consultar os usuários da MaestriaTech');
	}
};

/* PUT /colaborador/:id/xkey_usuario { xkey_usuario_id } (null ou 0 tira o vínculo): só supervisor ou acesso restrito */
module.exports.gravarXkeyUsuario = async function (req, res) {
	if (!exigirSupervisor(req, res, 'alterar o usuário MaestriaTech de um colaborador')) return;
	try {
		const codigo = codigoDe(req);
		const c = await colaborador(codigo);
		if (!c) return res.status(404).json({ message: 'Colaborador não encontrado.' });
		if (!(await colaboradorXkey.disponivel())) return res.status(409).json({ message: colaboradorXkey.MSG_SEM_COLUNA });
		const novo = colaboradorXkey.idInformado((req.body || {}).xkey_usuario_id);
		if (novo === null) return res.status(422).json({ message: 'Usuário da MaestriaTech inválido.', erros: ['Usuário MaestriaTech: informe um usuário da lista.'] });

		const vinculos = await colaboradorXkey.vinculos();
		const atual = vinculos.find((v) => Number(v.codigo) === codigo);
		const antesId = atual ? Number(atual.xkey) : 0;
		if (antesId === novo) return res.json({ message: 'Nada foi alterado.', xkey_usuario_id: novo || null });

		const usuario = novo ? await colaboradorXkey.conferir(req.empresa && req.empresa.cnpj, novo, codigo, vinculos) : null;
		try {
			await executar('UPDATE cad_vend SET XKEY_USUARIO_ID = :novo WHERE CODIGO = :codigo', { novo: novo || null, codigo });
		} catch (erro) {
			if (colaboradorXkey.duplicado(erro)) return res.status(409).json({ message: 'Este usuário da MaestriaTech já está vinculado a outro colaborador.' });
			throw erro;
		}
		await auditoria.registrar(req, {
			...LOG, registroId: codigo, acao: 'A',
			antes: { xkey_usuario: antesId ? `id ${antesId}` : '' }, depois: { xkey_usuario: usuario ? colaboradorXkey.descricao(usuario) : '' },
			rotulos: { xkey_usuario: 'Usuário MaestriaTech' }, descricao: nomeLog(c),
		});
		res.json({ message: novo ? 'Colaborador vinculado ao usuário da MaestriaTech: ele já pode entrar com o e-mail e a senha da Xkey.' : 'Vínculo com o usuário da MaestriaTech removido.', xkey_usuario_id: novo || null, vinculo: usuario });
	} catch (erro) {
		if (erro.status) return res.status(erro.status).json({ message: erro.message, erros: erro.erros });
		falha(res, erro, 'gravar o vínculo com o usuário da MaestriaTech');
	}
};
