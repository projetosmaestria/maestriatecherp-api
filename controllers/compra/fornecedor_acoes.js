const { QueryTypes } = require('sequelize');
const publico = require('../../databases/sq_publico');
const helper = require('../../utils/helper.util');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const { motivoOculto } = require('../../utils/fornecedor_visivel');
const estoqueUnidades = require('../../services/estoque/unidades');
const saldosTerceiros = require('../../services/estoque/saldos_terceiros');
const contatosFornecedor = require('./fornecedor_contatos');
const modulos = require('../../utils/modulos_cliente');

/*
 * Prévia e "Mais ações" da listagem de Cadastros > Fornecedores (as do menu de contexto da consulta de fornecedores
 * do SAX desktop, _Shared/forms_consulta/u_consultafornecedor.pas), com as permissões do desktop:
 *
 *   GET /fornecedor/:id/resumo        prévia: identificação, contato, pagamento, compras, contas a pagar e crédito
 *   GET /fornecedor/:id/credito       002.07  lançamentos de crédito/débito do fornecedor (cred_forn) e saldo
 *   GET /fornecedor/:id/compras       002.09 (produtos) / 002.10 (serviços) — itens das notas de compra
 *   GET /fornecedor/:id/vinculados    002.09  produtos vinculados ao fornecedor (código do produto no fornecedor)
 *   GET /fornecedor/:id/contatos      002.06  contatos do fornecedor (for_cont; janela "Contatos" do desktop)
 *   GET /fornecedor/:id/saldos        002.11  movimentos de saldo/R.M.A. de produtos do fornecedor (mvto_saldos)
 *   (o agrupamento na chamada de capital, do módulo Shopping, é gravado em PUT /fornecedor/:id/chamada-capital, fornecedor.js)
 *
 * Todas só para os fornecedores que o usuário vê na listagem (utils/fornecedor_visivel.js; 403 nos demais).
 * Os números de movimento (notas, contas a pagar) seguem as empresas liberadas para o usuário (utils/filiais_usuario.js).
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const FIN = () => bancoEmpresa.banco('financeiro');
const consultar = (sql, replacements) => publico.query(sql, { replacements, type: QueryTypes.SELECT });
const n = (v) => Number(v) || 0;
const r2 = (v) => Math.round(n(v) * 100) / 100;
const dataIso = (v) => {
	if (!v) return null;
	const t = v instanceof Date ? v.toISOString() : String(v);
	return t.slice(0, 10) > '1900-01-01' ? t.slice(0, 10) : null;
};
const dataValida = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');

const CAMINHO = 'Cadastros &gt; Colaboradores &gt; Busque o Vendedor &gt; Coluna de Ações &gt; Permissões de Acesso';
const PERMISSOES = {
	credito: { codigo: '002.07', acao: 'consultar o crédito do fornecedor', caminho: 'Aba Venda e Faturamento &gt; Cadastros &gt; Fornecedores &gt; 002 - Fornecedores &gt; Marcar Crédito (002.07)' },
	produtos: { codigo: '002.09', acao: 'ver os produtos comprados do fornecedor', caminho: 'Aba Venda e Faturamento &gt; Cadastros &gt; Fornecedores &gt; 002 - Fornecedores &gt; Marcar Produtos comprados deste fornecedor (002.09)' },
	servicos: { codigo: '002.10', acao: 'ver os serviços comprados do fornecedor', caminho: 'Aba Venda e Faturamento &gt; Cadastros &gt; Fornecedores &gt; 002 - Fornecedores &gt; Marcar Serviços comprados deste fornecedor (002.10)' },
	contatos: { codigo: '002.06', acao: 'ver os contatos do fornecedor', caminho: 'Aba Venda e Faturamento &gt; Cadastros &gt; Fornecedores &gt; 002 - Fornecedores &gt; Marcar Contatos (002.06)' },
	saldos: { codigo: '002.11', acao: 'ver os movimentos de saldo de produtos do fornecedor', caminho: 'Aba Venda e Faturamento &gt; Cadastros &gt; Fornecedores &gt; 002 - Fornecedores &gt; Marcar Movimentos de saldo de produtos deste fornecedor (002.11)' },
	notas: { codigo: '033.01', acao: 'consultar os faturamentos', caminho: 'Aba Venda e Faturamento &gt; Faturamento &gt; Consultas &gt; 033 - Faturamento - Consultas &gt; Marcar Consultar (033.01)' },
	pagar: { codigo: '115.01', acao: 'consultar contas a pagar', caminho: 'Aba Financeiro &gt; Pagamentos &gt; Lançamentos/baixas &gt; 115 - Geral &gt; Marcar Consultar (115.01)' },
};
const aviso = (p) => `Você não tem permissão para ${p.acao}.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${CAMINHO} &gt; ${p.caminho}</small>`;
const pode = (req, p) => req.supervisor === 'S' || helper.verificarPermissao(p.codigo, req.userId);

/** O usuário vê este fornecedor? Senão, responde 403. */
async function visivel(req, res, f) {
	const motivo = await motivoOculto(req, f);
	if (motivo) res.status(403).json({ message: motivo });
	return !motivo;
}

/** Fornecedor da rota (ou null com 404 ou 403 enviado). */
async function fornecedorDaRota(req, res) {
	const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
	const [f] = await consultar('SELECT CODIGO codigo, TRIM(RAZAO_SOCIAL) razao_social, TRIM(NOME_FANTASIA) nome_fantasia, ATIV_EMPR ativ_empr FROM cad_forn WHERE CODIGO = :codigo', { codigo });
	if (!f) { res.status(404).json({ message: 'Fornecedor não encontrado.' }); return null; }
	return (await visivel(req, res, f)) ? f : null;
}

async function exigir(req, res, p) {
	if (await pode(req, p)) return true;
	res.status(403).json({ message: aviso(p) });
	return false;
}

const paginacao = (q, padrao = 50) => ({
	limit: Math.min(Math.max(parseInt(q.limit, 10) || padrao, 1), 500),
	offset: Math.max(parseInt(q.offset, 10) || 0, 0),
});

// Notas de compra válidas do fornecedor (transação de compra, nota não cancelada), nas empresas liberadas
const NOTA_DE_COMPRA = (filtroFilial) => `nf.CLI_FOR = 'F' AND nf.CODIGO_CLI_FOR = :fornecedor AND COALESCE(nf.CANCELADA, 'N') <> 'S'
	AND EXISTS (SELECT 1 FROM ${PRI()}.transacoes t WHERE t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'C')${filtroFilial}`;

/** GET /fornecedor/:id/resumo — dados da prévia da listagem. */
module.exports.resumo = async function (req, res) {
	try {
		const codigo = Number(helper.verificarDecodificarPk(req.params.id)) || 0;
		const [f] = await consultar(`
			SELECT f.CODIGO codigo, TRIM(f.RAZAO_SOCIAL) razao_social, TRIM(f.NOME_FANTASIA) nome_fantasia, f.FIS_JUR tipo, TRIM(f.CNPJ) cnpj,
			       TRIM(f.INSCRICAO) inscricao, f.ATIVO ativo, f.ATIV_EMPR ativ_empr, f.REGIME_TRIBUT regime_tribut,
			       TRIM(f.TELEFONE) telefone, TRIM(f.CELULAR) celular, TRIM(f.EMAIL) email,
			       TRIM(f.ENDERECO) endereco, TRIM(f.NUMERO) numero, TRIM(f.COMPLEMENTO) complemento, TRIM(f.BAIRRO) bairro,
			       TRIM(f.CIDADE) cidade, TRIM(f.ESTADO) estado, TRIM(f.CEP) cep,
			       TRIM(f.BANCO) banco, TRIM(f.AGENCIA) agencia, TRIM(f.CONTA) conta, TRIM(f.CHAVE_PIX) chave_pix, TRIM(f.NOME_TITULAR_CONTA) titular,
			       TRIM(t.RAZAO_SOCIAL) transportadora, f.AGRUP_CHAMADACAP agrup_chamadacap,
			       IF(f.DATA_CADASTRO > '1900-01-01', DATE_FORMAT(f.DATA_CADASTRO, '%Y-%m-%d'), NULL) data_cadastro
			  FROM cad_forn f
			  LEFT JOIN cad_forn t ON t.CODIGO = f.TRANSPORTADORA AND f.TRANSPORTADORA > 0
			 WHERE f.CODIGO = :codigo`, { codigo });
		if (!f) return res.status(404).json({ message: 'Fornecedor não encontrado.' });
		if (!(await visivel(req, res, f))) return;

		const [contato] = await consultar(`SELECT TRIM(NOME) nome, TRIM(TELEFONE) telefone, TRIM(CELULAR) celular, TRIM(EMAIL) email, TRIM(SETOR) setor
			FROM for_cont WHERE FORNECEDOR = :codigo ORDER BY SEQUENCIA, CODIGO LIMIT 1`, { codigo }).catch(() => []);

		const r = { fornecedor: codigo };
		let compras;
		if (!(await pode(req, PERMISSOES.notas))) {
			compras = { bloqueado: true, mensagem: aviso(PERMISSOES.notas) };
		} else {
			const ff = await filiais.condicao(req, 'nf.FILIAL');
			const desde = new Date(); desde.setFullYear(desde.getFullYear() - 1);
			const [[ultima], [ano], [pedido]] = await Promise.all([
				consultar(`SELECT nf.CODIGO codigo, nf.NUMERO_NF numero, nf.DATA_EMISSAO data, nf.TOTAL_NF valor FROM ${PRI()}.cad_nf nf
					WHERE ${NOTA_DE_COMPRA(ff)} ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT 1`, r),
				consultar(`SELECT COUNT(*) notas, COALESCE(SUM(nf.TOTAL_NF), 0) valor FROM ${PRI()}.cad_nf nf
					WHERE ${NOTA_DE_COMPRA(ff)} AND nf.DATA_EMISSAO >= :desde`, { ...r, desde: desde.toISOString().slice(0, 10) }),
				consultar(`SELECT COUNT(*) abertos, MAX(c.DATA_CADASTRO) ultimo FROM ${PRI()}.cad_comp c
					WHERE c.FORNECEDOR = :fornecedor AND c.SITUACAO IN ('EA', 'AI', 'FP')${await filiais.condicao(req, 'c.FILIAL')}`, r),
			]);
			compras = {
				ultima: ultima ? { codigo: ultima.codigo, numero: ultima.numero, data: dataIso(ultima.data), valor: r2(ultima.valor) } : null,
				notas_12_meses: n(ano.notas), valor_12_meses: r2(ano.valor),
				pedidos_abertos: n(pedido.abertos), ultimo_pedido: dataIso(pedido.ultimo),
			};
		}

		let financeiro;
		if (!(await pode(req, PERMISSOES.pagar))) {
			financeiro = { bloqueado: true, mensagem: aviso(PERMISSOES.pagar) };
		} else {
			const [p] = await consultar(`
				SELECT COALESCE(SUM(cp.VALOR), 0) a_pagar, COUNT(*) titulos,
				       COALESCE(SUM(IF(cp.VENCIMENTO < CURDATE(), cp.VALOR, 0)), 0) vencido, SUM(cp.VENCIMENTO < CURDATE()) titulos_vencidos,
				       MIN(cp.VENCIMENTO) proximo
				  FROM ${FIN()}.ct_pagar cp
				 WHERE cp.FORNECEDOR = :fornecedor AND (cp.DATA_PGTO IS NULL OR cp.DATA_PGTO <= '1900-01-01') AND IFNULL(cp.AGRUP_DESTINO, 0) = 0${await filiais.condicao(req, 'cp.FILIAL')}`, r);
			financeiro = {
				a_pagar: r2(p.a_pagar), titulos: n(p.titulos), vencido: r2(p.vencido), titulos_vencidos: n(p.titulos_vencidos),
				proximo: dataIso(p.proximo),
			};
		}

		let credito;
		if (!(await pode(req, PERMISSOES.credito))) {
			credito = { bloqueado: true, mensagem: aviso(PERMISSOES.credito) };
		} else {
			const [c] = await consultar(`SELECT COALESCE(SUM(IF(CREDITO_DEBITO = 'D', -VALOR, VALOR)), 0) saldo, COUNT(*) lancamentos
				FROM ${FIN()}.cred_forn WHERE FORNECEDOR = :fornecedor`, r);
			credito = { saldo: r2(c.saldo), lancamentos: n(c.lancamentos) };
		}

		const selos = await require('../../services/compras/avaliacao_fornecedor/selo').selosSeAtiva([codigo]).catch(() => null);
		const avaliacao = selos ? require('./fornecedor').resumoSelo(selos.get(codigo)) : undefined;
		// Chamada de capital (Shopping): só vem com o módulo liberado
		const chamadaCapital = await modulos.ativo('shopping').catch(() => false);
		const { agrup_chamadacap: agrupChamadaCap, ...dados } = f;
		res.json({
			...dados, codigo: helper.verificarCodificarPk(f.codigo), contato: contato || null, compras, financeiro, credito, avaliacao,
			...(chamadaCapital ? { agrup_chamadacap: agrupChamadaCap === 'N' ? 'N' : 'S' } : {}),
		});
	} catch (erro) {
		console.error('Resumo do fornecedor:', erro);
		res.status(500).json({ message: 'Erro ao montar o resumo do fornecedor.' });
	}
};

/** GET /fornecedor/:id/credito — lançamentos de crédito (C) e débito (D) e o saldo. */
module.exports.credito = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.credito))) return;
		const f = await fornecedorDaRota(req, res);
		if (!f) return;
		const { limit, offset } = paginacao(req.query);
		const r = { fornecedor: f.codigo, limit, offset };
		const [[tot], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total, COALESCE(SUM(IF(CREDITO_DEBITO = 'D', -VALOR, VALOR)), 0) saldo FROM ${FIN()}.cred_forn WHERE FORNECEDOR = :fornecedor`, r),
			consultar(`SELECT CODIGO codigo, DATA data, VALOR valor, CREDITO_DEBITO tipo, TRIM(CONVERT(CAST(HISTORICO AS CHAR CHARACTER SET latin1) USING utf8)) historico
				FROM ${FIN()}.cred_forn WHERE FORNECEDOR = :fornecedor ORDER BY DATA DESC, CODIGO DESC LIMIT :limit OFFSET :offset`, r),
		]);
		res.json({
			total: n(tot.total), saldo: r2(tot.saldo),
			data: linhas.map((l) => ({ codigo: l.codigo, data: dataIso(l.data), valor: r2(l.valor), tipo: l.tipo === 'D' ? 'D' : 'C', historico: l.historico || '' })),
		});
	} catch (erro) {
		console.error('Crédito do fornecedor:', erro);
		res.status(500).json({ message: 'Erro ao consultar o crédito do fornecedor.' });
	}
};

/** GET /fornecedor/:id/compras?tipo=produtos|servicos&agrupar=1&texto=&data_inicial=&data_final= — itens das notas de compra. */
module.exports.compras = async function (req, res) {
	try {
		const servicos = req.query.tipo === 'servicos';
		if (!(await exigir(req, res, servicos ? PERMISSOES.servicos : PERMISSOES.produtos))) return;
		const f = await fornecedorDaRota(req, res);
		if (!f) return;
		const { limit, offset } = paginacao(req.query);
		const agrupar = String(req.query.agrupar) !== '0';
		const r = { fornecedor: f.codigo, limit, offset, texto: `%${String(req.query.texto || '').trim()}%`, ini: dataValida(req.query.data_inicial), fim: dataValida(req.query.data_final) };
		const ff = await filiais.condicao(req, 'nf.FILIAL');
		const filtros = [
			r.ini ? 'AND nf.DATA_EMISSAO >= :ini' : '', r.fim ? 'AND nf.DATA_EMISSAO <= :fim' : '',
		].join(' ');
		const tabela = servicos ? 'mvto_servicos' : 'mvto_produtos';
		// Código exibido ao lado do produto: parâmetro do sistema COD_PROD_COMPRA (como ProdFornec.pas)
		const [param] = await consultar(`SELECT COD_PROD_COMPRA c FROM ${PRI()}.parametros LIMIT 1`);
		const exibido = servicos ? 'm.SERVICO' : ({ 1: 'x.NUM_FABRICANTE', 2: 'x.NUM_ORIGINAL', 3: 'x.OUTRO_COD' }[n(param && param.c)] || 'm.PRODUTO');
		const item = servicos
			? { col: 'm.SERVICO', join: 'LEFT JOIN cad_serv x ON x.CODIGO = m.SERVICO', desc: "COALESCE(NULLIF(TRIM(x.APLICACAO), ''), TRIM(m.COMPLEMENTO))", busca: "(COALESCE(NULLIF(TRIM(x.APLICACAO), ''), TRIM(m.COMPLEMENTO)) LIKE :texto OR m.SERVICO = :codigoTexto)" }
			: { col: 'm.PRODUTO', join: 'LEFT JOIN cad_prod x ON x.CODIGO = m.PRODUTO', desc: 'TRIM(x.DESCRICAO)', busca: '(x.DESCRICAO LIKE :texto OR m.PRODUTO = :codigoTexto OR x.NUM_FABRICANTE LIKE :texto OR x.NUM_ORIGINAL LIKE :texto)' };
		r.codigoTexto = /^\d+$/.test(String(req.query.texto || '').trim()) ? Number(req.query.texto) : -1;
		const texto = String(req.query.texto || '').trim() ? `AND ${item.busca}` : '';
		const base = `FROM ${PRI()}.${tabela} m
			JOIN ${PRI()}.cad_nf nf ON nf.CODIGO = m.CHAVE_MVTO
			${item.join}
			WHERE ${servicos ? '' : "m.TIPO = 'F' AND "}COALESCE(m.CANCELADA, 'N') = 'N' AND ${NOTA_DE_COMPRA(ff)} ${filtros} ${texto}`;
		if (agrupar) {
			const [[tot], linhas] = await Promise.all([
				consultar(`SELECT COUNT(DISTINCT ${item.col}) total ${base}`, r),
				// Produtos: notas em unidades diferentes só somam na unidade base (mvto_produtos.QUANTIDADE); a unidade e o
				// último preço são os da unidade base
				consultar(`SELECT ${item.col} codigo, MAX(TRIM(${exibido})) codigo_exibido, MAX(${item.desc}) descricao, ${servicos ? "''" : `MAX(${estoqueUnidades.sql.siglaBase('m.PRODUTO')})`} unidade, COUNT(DISTINCT nf.CODIGO) compras,
					SUM(m.QUANTIDADE) quantidade, SUM(m.TOTAL) valor, MAX(nf.DATA_EMISSAO) ultima,
					SUBSTRING_INDEX(GROUP_CONCAT(m.VALOR_UNITARIO ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC), ',', 1) ultimo_preco
					${base} GROUP BY ${item.col} ORDER BY ultima DESC LIMIT :limit OFFSET :offset`, r),
			]);
			return res.json({ total: n(tot.total), data: linhas.map((l) => ({ codigo: l.codigo, codigo_exibido: l.codigo_exibido || String(l.codigo), descricao: l.descricao || '', unidade: l.unidade || '', compras: n(l.compras), quantidade: n(l.quantidade), valor: r2(l.valor), ultimo_preco: estoqueUnidades.arredondar(l.ultimo_preco, 4), ultima: dataIso(l.ultima) })) });
		}
		const [[tot], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total ${base}`, r),
			// Produtos: quantidade, unidade e unitário na unidade do documento (e a quantidade na unidade base ao lado)
			consultar(`SELECT ${item.col} codigo, TRIM(${exibido}) codigo_exibido, ${item.desc} descricao,
				${servicos ? "'' unidade, m.QUANTIDADE quantidade, m.VALOR_UNITARIO unitario, 1 fator, m.QUANTIDADE quantidade_base, '' unidade_base" : estoqueUnidades.sql.colunasItem('m')}, m.TOTAL valor,
				nf.DATA_EMISSAO data, nf.CODIGO nota_codigo, nf.NUMERO_NF nota
				${base} ORDER BY nf.DATA_EMISSAO DESC, nf.CODIGO DESC LIMIT :limit OFFSET :offset`, r),
		]);
		res.json({ total: n(tot.total), data: linhas.map((l) => ({ codigo: l.codigo, codigo_exibido: l.codigo_exibido || String(l.codigo), descricao: l.descricao || '', ...estoqueUnidades.camposItem(l), unitario: r2(l.unitario), valor: r2(l.valor), data: dataIso(l.data), nota_codigo: l.nota_codigo, nota: l.nota })) });
	} catch (erro) {
		console.error('Compras do fornecedor:', erro);
		res.status(500).json({ message: 'Erro ao consultar as compras do fornecedor.' });
	}
};

/** GET /fornecedor/:id/vinculados?texto= — produtos vinculados ao fornecedor (for_prod: código no fornecedor, última compra e custo). */
module.exports.vinculados = async function (req, res) {
	try {
		if (!(await exigir(req, res, PERMISSOES.produtos))) return;
		const f = await fornecedorDaRota(req, res);
		if (!f) return;
		const { limit, offset } = paginacao(req.query);
		const texto = String(req.query.texto || '').trim();
		const r = { fornecedor: f.codigo, limit, offset, texto: `%${texto}%`, codigoTexto: /^\d+$/.test(texto) ? Number(texto) : -1 };
		const busca = texto ? 'AND (p.DESCRICAO LIKE :texto OR fp.COD_PROD LIKE :texto OR fp.PRODUTO = :codigoTexto OR p.NUM_FABRICANTE LIKE :texto OR p.NUM_ORIGINAL LIKE :texto)' : '';
		const base = `FROM ${PRI()}.for_prod fp LEFT JOIN cad_prod p ON p.CODIGO = fp.PRODUTO WHERE fp.FORNECEDOR = :fornecedor ${busca}`;
		const [[tot], linhas] = await Promise.all([
			consultar(`SELECT COUNT(*) total ${base}`, r),
			consultar(`SELECT fp.PRODUTO produto, TRIM(p.DESCRICAO) descricao, TRIM(p.NUM_ORIGINAL) referencia, TRIM(fp.COD_PROD) codigo_fornecedor,
				fp.ULT_COMPRA ultima_compra, fp.ULT_CUSTO ultimo_custo, p.ATIVO ativo,
				(SELECT TRIM(u.SIGLA) FROM unid_prod u WHERE u.PRODUTO = fp.PRODUTO ORDER BY u.PADR_ENT = 'S' DESC LIMIT 1) unidade
				${base} ORDER BY fp.ULT_COMPRA DESC, p.DESCRICAO LIMIT :limit OFFSET :offset`, r),
		]);
		const verCusto = await pode(req, { codigo: '009.11' });
		res.json({
			total: n(tot.total),
			data: linhas.map((l) => ({
				produto: l.produto, descricao: l.descricao || `Produto ${l.produto}`, referencia: l.referencia || '', codigo_fornecedor: l.codigo_fornecedor || '',
				ultima_compra: dataIso(l.ultima_compra), ultimo_custo: verCusto ? n(l.ultimo_custo) : null, ativo: l.ativo === 'N' ? 'N' : 'S', unidade: l.unidade || '',
			})),
		});
	} catch (erro) {
		console.error('Produtos vinculados do fornecedor:', erro);
		res.status(500).json({ message: 'Erro ao consultar os produtos vinculados.' });
	}
};

module.exports.PERMISSOES = PERMISSOES;

/** GET /fornecedor/:id/contatos — contatos do fornecedor, com o telefone, o fax e o e-mail do cadastro (como o desktop). */
module.exports.contatos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.contatos)) return;
		const f = await fornecedorDaRota(req, res);
		if (!f) return;
		const [cadastro] = await consultar('SELECT TRIM(TELEFONE) telefone, TRIM(FAX) fax, TRIM(CELULAR) celular, TRIM(EMAIL) email FROM cad_forn WHERE CODIGO = :codigo', { codigo: f.codigo });
		const data = await contatosFornecedor.ler(f.codigo);
		res.json({ fornecedor: f.codigo, cadastro: cadastro || {}, total: data.length, data });
	} catch (erro) {
		console.error('Erro nos contatos do fornecedor:', erro);
		res.status(500).json({ message: 'Erro ao consultar os contatos do fornecedor.' });
	}
};

/** GET /fornecedor/:id/saldos — saldo por produto e movimentos de saldo/R.M.A. (services/estoque/saldos_terceiros.js). */
module.exports.saldos = async function (req, res) {
	try {
		if (!await exigir(req, res, PERMISSOES.saldos)) return;
		const f = await fornecedorDaRota(req, res);
		if (!f) return;
		res.json({ fornecedor: f.codigo, ...await saldosTerceiros.consultar(req, { cliFor: 'F', codigo: f.codigo, query: req.query }) });
	} catch (erro) {
		console.error('Erro nos saldos do fornecedor:', erro);
		res.status(500).json({ message: 'Erro ao consultar os movimentos de saldo do fornecedor.' });
	}
};
