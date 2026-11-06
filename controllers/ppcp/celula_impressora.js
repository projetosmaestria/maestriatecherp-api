const { QueryTypes } = require('sequelize');
const producao = require('../../databases/sq_producao');
const bancoEmpresa = require('../../utils/banco_empresa');
const roteiro = require('../../services/ppcp/roteiro');
const etiqueta = require('../../services/ppcp/etiqueta_termica');
const fila = require('../../services/ppcp/fila_etiquetas');

/*
 * Impressora de etiquetas da célula de trabalho do usuário logado.
 * A célula vem de cad_vend.CELULA_TRABALHO (publico) e a impressora de celulas_trab.IMPRESSORA_TIPO / IMPRESSORA_ENDERECO
 * (script CELULA_TRABALHO_IMPRESSORA do SAX). Sem as colunas no banco, responde sem impressora.
 * O envio da etiqueta é feito pela API (o celular pode estar fora da rede da impressora) e só para o endereço
 * cadastrado na célula do usuário: o endereço nunca vem da requisição.
 */
const PUBLICO = bancoEmpresa.banco('publico');
const PRODUCAO = bancoEmpresa.banco('producao');

async function impressoraDoUsuario(userId) {
	const temLinguagem = await roteiro.temColuna('celulas_trab', 'IMPRESSORA_LINGUAGEM');
	const temImpressora = (await roteiro.temColuna('celulas_trab', 'IMPRESSORA_TIPO')) && (await roteiro.temColuna('celulas_trab', 'IMPRESSORA_ENDERECO'));
	const [r] = await producao.query(
		`SELECT v.CELULA_TRABALHO celula, TRIM(c.NOME) celula_nome${temImpressora ? ", IF(c.IMPRESSORA_TIPO IN ('IP', 'API'), c.IMPRESSORA_TIPO, 'LOCAL') impressora_tipo, TRIM(c.IMPRESSORA_ENDERECO) impressora_endereco" : ''}${temImpressora && temLinguagem ? ", IF(c.IMPRESSORA_LINGUAGEM IN ('ESCPOS', 'PPLA'), c.IMPRESSORA_LINGUAGEM, 'ZPL') impressora_linguagem" : ''}
		 FROM ${PUBLICO}.cad_vend v LEFT JOIN ${PRODUCAO}.celulas_trab c ON c.CODIGO = v.CELULA_TRABALHO
		 WHERE v.CODIGO = :usuario LIMIT 1`,
		{ type: QueryTypes.SELECT, replacements: { usuario: Number(userId) || 0 } }
	);
	return {
		celula: Number(r && r.celula) || 0,
		celula_nome: (r && r.celula_nome) || '',
		impressora_tipo: (r && r.impressora_tipo) || '',
		impressora_endereco: (r && r.impressora_endereco) || '',
		// Padrão da célula (Células de trabalho > Impressora > Linguagem); vazio quando o banco ainda não tem a coluna
		impressora_linguagem: (r && r.impressora_linguagem) || '',
	};
}

/** GET /celula_trabalho/impressora/usuario */
module.exports.doUsuario = async function (req, res) {
	try {
		res.json(await impressoraDoUsuario(req.userId));
	} catch (erro) {
		console.error('Erro ao buscar a impressora da célula do usuário:', erro);
		res.status(500).json({ message: 'Não foi possível consultar a impressora da célula.' });
	}
};

const texto = (v, max) => String(v === undefined || v === null ? '' : v).trim().slice(0, max);

/**
 * POST /celula_trabalho/impressora/imprimir
 * { cod_barras, produto, producao, cliente ("código - nome"), os (número da OS = cad_orca.CODIGO), operacao, copias (1-500), linguagem: 'ZPL' | 'ESCPOS' | 'PPLA' }
 * Monta os comandos e envia para a impressora de rede da célula do usuário.
 */
module.exports.imprimir = async function (req, res) {
	try {
		const b = req.body || {};
		const codBarras = texto(b.cod_barras, 60);
		if (!/^[A-Za-z0-9._\-]{1,60}$/.test(codBarras)) return res.status(422).json({ message: 'Código de barras da operação inválido.' });
		const copias = Math.min(Math.max(parseInt(b.copias, 10) || 1, 1), 500);

		const imp = await impressoraDoUsuario(req.userId);
		// A linguagem é a cadastrada na célula; só sem ela (banco sem a coluna) vale a enviada pela tela
		const linguagem = String(imp.impressora_linguagem || b.linguagem || 'ZPL').toUpperCase();
		if (!etiqueta.LINGUAGENS.includes(linguagem)) return res.status(422).json({ message: 'Tipo de impressora inválido (use ZPL, ESCPOS ou PPLA).' });
		if (!imp.celula) return res.status(422).json({ message: 'O seu usuário não tem célula de trabalho cadastrada (Colaboradores).' });
		if (!imp.impressora_endereco) return res.status(422).json({ message: `A célula "${imp.celula_nome}" não tem impressora cadastrada (Células de trabalho > Impressora).` });
		if (imp.impressora_tipo !== 'IP' && imp.impressora_tipo !== 'API') {
			return res.status(422).json({ message: `A impressora da célula "${imp.celula_nome}" é do tipo LOCAL (ligada a um computador): a API só envia para impressoras de rede (IP) ou para o serviço de impressão (API).` });
		}

		const dadosEtiqueta = {
			cod_barras: codBarras,
			produto: texto(b.produto, 200),
			producao: texto(b.producao, 60),
			cliente: texto(b.cliente, 200),
			operacao: texto(b.operacao, 80),
			os: texto(b.os, 40),
		};
		const bytes = etiqueta.montar(linguagem, dadosEtiqueta, copias);

		// Tipo API: não envia na hora. A etiqueta entra na fila do serviço e o agente de impressão (agente-impressao)
		// busca as pendentes, imprime na impressora local ou de rede dele e confirma.
		if (imp.impressora_tipo === 'API') {
			const servico = fila.nomeDoServico(imp.impressora_endereco);
			if (!servico) {
				return res.status(422).json({ message: `O nome do serviço de impressão da célula "${imp.celula_nome}" é inválido (use letras, números, ponto, sublinhado e hífen, até 50 caracteres). Corrija em Células de trabalho > Impressora.` });
			}
			if (!(await fila.existeTabela())) {
				return res.status(422).json({ message: 'O banco desta empresa ainda não tem a fila de etiquetas (scripts_banco/script_fila_etiquetas.sql).' });
			}
			const filaId = await fila.enfileirar({ servico, celulaId: imp.celula, usuarioId: req.userId, linguagem, etiqueta: dadosEtiqueta, copias, comandos: bytes });
			return res.json({
				success: true,
				enfileirada: true,
				fila_id: Number(filaId),
				message: `${copias} etiqueta(s) na fila do serviço "${servico}" (célula ${imp.celula_nome}). Saem em até 1 minuto, quando o agente de impressão buscar a fila.`,
				celula: imp.celula_nome,
				impressora: `serviço ${servico}`,
			});
		}

		const destino = await etiqueta.enviar(imp.impressora_endereco, bytes);
		res.json({ success: true, message: `${copias} etiqueta(s) enviada(s) para a impressora da célula ${imp.celula_nome}.`, celula: imp.celula_nome, impressora: `${destino.host}:${destino.porta}`, copias });
	} catch (erro) {
		if (erro instanceof etiqueta.ErroImpressora) return res.status(erro.status).json({ message: erro.message });
		console.error('Erro ao imprimir a etiqueta da operação:', erro);
		res.status(500).json({ message: 'Não foi possível enviar a etiqueta para a impressora.' });
	}
};
