const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const anexos = require('../../services/vendas/anexos_venda');
const { PERMISSAO, LOG, pode, semPermissao, entidade, agora, paraLatin1 } = require('./pedido_venda').interno;
const { registroDaRota, ehPedido, nomeRegistro } = require('./pedido_venda_acoes').interno;

/*
 * Anexos do orçamento, OS, contrato ou pedido de venda ("Anexos" do menu da consulta do desktop, ORCAMENTOS.pas
 * ppAnexosClick 7225), nas tabelas do desktop anexo + anexo_pedido (services/vendas/anexos_venda.js):
 *
 *   GET    /pedidos_venda/:id/anexos             lista (sem o conteúdo) + se o tipo de pedido exige anexo para finalizar
 *   POST   /pedidos_venda/:id/anexos             inclui { arquivos: [{ nome, descricao?, conteudo (base64) }] }
 *   GET    /pedidos_venda/:id/anexos/:anexo      o arquivo (?baixar=1 para download)
 *   DELETE /pedidos_venda/:id/anexos/:anexo      remove
 *
 * Consultar e baixar: quem vê o registro (a consulta da tela). Incluir e remover: 017.77 "Altera Anexo em Contratos em
 * Aberto" no orçamento/OS/contrato em aberto e 019.38 "Altera Anexo em Contratos Finalizados" no pedido, como o
 * desktop. Inclusão e remoção vão para a auditoria do registro (Histórico de alterações) e para o log do desktop.
 */

const P = () => bancoEmpresa.prefixo();
const PRI = () => `${P()}_principal`;
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const executar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { replacements, transaction });
const inserir = (sql, replacements, transaction) => db_principal.query(sql, { replacements, transaction, type: QueryTypes.INSERT });

const CAMINHO_017 = PERMISSAO.novo.caminho;
const CAMINHO_019 = PERMISSAO.estornar.caminho;
const ALTERAR = {
	aberto: { codigo: '017.77', nome: 'Altera Anexo em Contratos em Aberto', caminho: CAMINHO_017 },
	pedido: { codigo: '019.38', nome: 'Altera Anexo em Contratos Finalizados', caminho: CAMINHO_019 },
};
const permissaoAlterar = (r) => (ehPedido(r) ? ALTERAR.pedido : ALTERAR.aberto);
const tamanho = (b) => (b >= 1048576 ? `${(b / 1048576).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

/** GET /pedidos_venda/:id/anexos */
module.exports.listar = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const [lista, [cab], podeAlterar] = await Promise.all([
			anexos.listar(r.codigo),
			consultar(`SELECT TIPO_PEDIDO t FROM ${PRI()}.cad_orca WHERE CODIGO = :c`, { c: r.codigo }),
			pode(permissaoAlterar(r), req),
		]);
		const regra = await anexos.exigeAnexo(cab && cab.t);
		const perm = permissaoAlterar(r);
		res.json({
			data: lista,
			pode_alterar: podeAlterar,
			permissao_alterar: perm.codigo,
			aviso_alterar: podeAlterar ? '' : `Você não tem permissão para incluir ou remover anexos.<br><br><b>Solicite a um supervisor a liberação no caminho:</b><br><small>${perm.caminho} &gt; ${perm.codigo} - ${perm.nome}</small>`,
			exige_para_finalizar: regra.exige && r.situacao === 'EA',
			tipo_pedido_nome: regra.tipo_nome || '',
			limite_por_envio: anexos.LIMITE_POR_ENVIO,
			limite_por_registro: anexos.LIMITE_POR_REGISTRO,
			tamanho_maximo: anexos.tamanhoMaximo(await anexos.maxPacote()),
		});
	} catch (erro) {
		console.error('Erro ao listar anexos da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao carregar os anexos.' });
	}
};

/** POST /pedidos_venda/:id/anexos */
module.exports.incluir = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const perm = permissaoAlterar(r);
		if (!(await pode(perm, req))) return semPermissao(res, `incluir anexos ${ehPedido(r) ? 'em pedidos' : 'em orçamentos, OS e contratos em aberto'}`, perm);
		if (r.situacao === 'CA') return res.status(409).json({ message: `${nomeRegistro(r)} está cancelado: não recebe anexos.` });
		const atuais = await anexos.listar(r.codigo);
		const maxBytes = anexos.tamanhoMaximo(await anexos.maxPacote());
		const lidos = anexos.lerArquivos((req.body || {}).arquivos, { existentes: atuais.length, maxBytes });
		if (lidos.erros.length) return res.status(422).json({ message: lidos.erros.join(' '), erros: lidos.erros });
		const hoje = agora().data;
		const incluidos = await db_principal.transaction(async (transaction) => {
			const ids = [];
			for (const a of lidos.arquivos) {
				const [id] = await inserir(`INSERT INTO ${PRI()}.anexo (DESCRICAO, TIPO_ARQUIVO, ARQUIVO, DATA_CADASTRO, DATA_ALTERACAO)
					VALUES (:descricao, :tipo, :arquivo, :hoje, :hoje)`, { descricao: a.descricao, tipo: a.tipo, arquivo: a.conteudo, hoje }, transaction);
				await inserir(`INSERT INTO ${PRI()}.anexo_pedido (PEDIDO_ID, ANEXO_ID) VALUES (:pedido, :anexo)`, { pedido: r.codigo, anexo: id }, transaction);
				ids.push({ id, descricao: a.descricao, tipo: a.tipo, tamanho: a.tamanho });
			}
			return ids;
		});
		const texto = incluidos.map((a) => `${a.descricao}${a.tipo.toLowerCase()} (${tamanho(a.tamanho)})`).join(', ');
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, anexos: 'Anexos' }, entidade: entidade(r), registroId: r.codigo, acao: 'A',
			antes: { anexos: atuais.map((a) => a.descricao).join(', ') || '(nenhum)' },
			depois: { anexos: [...atuais.map((a) => a.descricao), ...incluidos.map((a) => a.descricao)].join(', ') },
			descricao: paraLatin1(`nº ${r.codigo}: anexo incluído (${texto})`).slice(0, 250),
		});
		res.status(201).json({
			message: incluidos.length === 1 ? `Anexo "${incluidos[0].descricao}" incluído.` : `${incluidos.length} anexos incluídos.`,
			data: await anexos.listar(r.codigo),
		});
	} catch (erro) {
		console.error('Erro ao incluir anexo da venda:', erro);
		if (!res.headersSent) {
			const pacote = /max_allowed_packet|packet bigger/i.test(String(erro && (erro.message || (erro.parent && erro.parent.message))));
			res.status(pacote ? 413 : 500).json({ message: pacote ? 'O arquivo é maior do que o banco de dados aceita. Envie um arquivo menor (ou um de cada vez).' : 'Erro ao incluir o anexo. Nada foi gravado.' });
		}
	}
};

/** GET /pedidos_venda/:id/anexos/:anexo — o arquivo. */
module.exports.abrir = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const id = Number(req.params.anexo) || 0;
		const [a] = await consultar(`
			SELECT a.ARQUIVO arquivo, TRIM(a.DESCRICAO) descricao, TRIM(a.TIPO_ARQUIVO) tipo FROM ${PRI()}.anexo a
			  JOIN ${PRI()}.anexo_pedido v ON v.ANEXO_ID = a.ID AND v.PEDIDO_ID = :pedido WHERE a.ID = :id LIMIT 1`, { pedido: r.codigo, id });
		if (!a || !a.arquivo) return res.status(404).json({ message: 'Anexo não encontrado neste registro.' });
		const buf = Buffer.isBuffer(a.arquivo) ? a.arquivo : Buffer.from(a.arquivo);
		const nome = anexos.nomeArquivo(a.descricao || `anexo-${id}`, a.tipo);
		res.setHeader('Content-Type', anexos.mimeDe(a.tipo, buf.slice(0, 8)));
		res.setHeader('Content-Length', buf.length);
		res.setHeader('Content-Disposition', `${req.query.baixar ? 'attachment' : 'inline'}; filename="${nome.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nome)}`);
		res.end(buf);
	} catch (erro) {
		console.error('Erro ao abrir anexo da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao abrir o anexo.' });
	}
};

/** DELETE /pedidos_venda/:id/anexos/:anexo */
module.exports.remover = async function (req, res) {
	try {
		const r = await registroDaRota(req, res);
		if (!r) return;
		const perm = permissaoAlterar(r);
		if (!(await pode(perm, req))) return semPermissao(res, `remover anexos ${ehPedido(r) ? 'de pedidos' : 'de orçamentos, OS e contratos em aberto'}`, perm);
		const id = Number(req.params.anexo) || 0;
		const atuais = await anexos.listar(r.codigo);
		const alvo = atuais.find((a) => a.id === id);
		if (!alvo) return res.status(404).json({ message: 'Anexo não encontrado neste registro.' });
		await db_principal.transaction(async (transaction) => {
			await executar(`DELETE FROM ${PRI()}.anexo_pedido WHERE PEDIDO_ID = :pedido AND ANEXO_ID = :id`, { pedido: r.codigo, id }, transaction);
			// O arquivo só sai quando nenhum outro registro aponta para ele (o desktop não compartilha, mas não custa conferir)
			const [outros] = await consultar(`SELECT
				(SELECT COUNT(*) FROM ${PRI()}.anexo_pedido WHERE ANEXO_ID = :id) + (SELECT COUNT(*) FROM ${PRI()}.anexo_pedido_compra WHERE ANEXO_ID = :id)
				+ (SELECT COUNT(*) FROM ${PRI()}.anexo_conta_pagar WHERE ANEXO_ID = :id) + (SELECT COUNT(*) FROM ${PRI()}.anexo_conta_receber WHERE ANEXO_ID = :id) n`, { id }, transaction);
			if (!(Number(outros && outros.n) > 0)) await executar(`DELETE FROM ${PRI()}.anexo WHERE ID = :id`, { id }, transaction);
		});
		await auditoria.registrar(req, {
			...LOG, rotulos: { ...LOG.rotulos, anexos: 'Anexos' }, entidade: entidade(r), registroId: r.codigo, acao: 'A',
			antes: { anexos: atuais.map((a) => a.descricao).join(', ') },
			depois: { anexos: atuais.filter((a) => a.id !== id).map((a) => a.descricao).join(', ') || '(nenhum)' },
			descricao: paraLatin1(`nº ${r.codigo}: anexo removido (${alvo.nome_arquivo})`).slice(0, 250),
		});
		res.json({ message: `Anexo "${alvo.descricao}" removido.`, data: atuais.filter((a) => a.id !== id) });
	} catch (erro) {
		console.error('Erro ao remover anexo da venda:', erro);
		if (!res.headersSent) res.status(500).json({ message: 'Erro ao remover o anexo. Nada foi alterado.' });
	}
};

module.exports.ALTERAR = ALTERAR;
