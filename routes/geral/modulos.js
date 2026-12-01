const express = require('express');
const verificarjwt = require('../../middlewares/verificarjwt');
const instalados = require('../../utils/modulos_instalados');
const licenca = require('../../utils/modulos_cliente');

/*
 * Módulos contratados à parte (instalados ao lado da API, ver utils/modulos_instalados.js).
 *   GET /modulos                       módulos instalados e se a empresa do login tem a licença de cada um
 *   GET /modulos/:nome/parametros      parâmetros da empresa do módulo (aba do módulo em Empresas > Parâmetros da empresa)
 *   PUT /modulos/:nome/parametros      grava os parâmetros (o módulo confere a permissão e registra o log)
 * Os parâmetros só respondem com o módulo instalado (senão 404) e licenciado (senão 403).
 */

const router = express.Router();

router.get('/', verificarjwt, async (req, res) => {
	try {
		const lista = [];
		for (const m of instalados.listar()) lista.push({ nome: m.nome, rotulo: m.rotulo, licenciado: await licenca.licenciado(m.nome) });
		res.json(lista);
	} catch (erro) {
		console.error('[Módulos] Erro ao listar:', erro);
		res.status(500).json({ message: 'Não foi possível consultar os módulos agora.' });
	}
});

function parametros(acao) {
	return [verificarjwt, (req, res, next) => {
		const modulo = instalados.porNome(req.params.nome);
		const rotina = modulo && modulo.parametrosEmpresa && modulo.parametrosEmpresa[acao];
		if (typeof rotina !== 'function') return res.status(404).json({ message: 'Módulo não encontrado.' });
		req.moduloInstalado = modulo;
		return licenca.exigir(modulo.nome, modulo.rotulo)(req, res, (erro) => (erro ? next(erro) : rotina(req, res, next)));
	}];
}

router.get('/:nome/parametros', ...parametros('ler'));
router.put('/:nome/parametros', ...parametros('gravar'));

module.exports = router;
